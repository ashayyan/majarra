import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApprovalCard, KEY_GUARD_MS, type RiskClass } from '../src/approval/ApprovalCard';
import en from '../src/i18n/en.json';
import { askOf, recordOf, yesTo } from './helpers';

/** What the card is called: who asks, and to do what. */
const CARD = { name: askOf('Bash') };
/** The button that says yes says what happens. */
const YES = { name: yesTo('Bash') };
const COMMAND = 'Remove-Item -Recurse -Force "C:\\Users\\Ahmad\\Downloads\\old"';

function renderCard(
  props: Partial<Parameters<typeof ApprovalCard>[0]> = {},
) {
  const onApprove = vi.fn();
  const onDeny = vi.fn();
  const utils = render(
    <ApprovalCard tool="Bash" command={COMMAND} risk="shell" onApprove={onApprove} onDeny={onDeny} {...props} />,
  );
  return { ...utils, onApprove, onDeny, user: userEvent.setup() };
}

// user-event schedules its own steps on timers; under fake timers the returned
// promise only settles once those timers are flushed.
async function pressUnderFakeTimers(user: ReturnType<typeof userEvent.setup>, keys: string) {
  const done = user.keyboard(keys);
  await vi.advanceTimersByTimeAsync(0);
  await done;
}

describe('ApprovalCard (P1-F2a)', () => {
  it('is a named region that shows the risk class and the command, and no engine name', () => {
    renderCard();
    const card = screen.getByRole('region', CARD);
    expect(card).not.toHaveTextContent('Bash');
    expect(within(card).getByText(en.riskShell)).toHaveAttribute('data-risk', 'shell');
    const block = within(card).getByRole('region', { name: en.approvalCommand });
    expect(block.tagName).toBe('PRE');
    expect(block).toHaveTextContent(COMMAND);
  });

  it('keeps the command text exactly as given, with no bidi markup inside it', () => {
    const command = 'echo "hello world" > C:\\temp\\x.txt && del /q *.tmp';
    renderCard({ command });
    const block = screen.getByRole('region', { name: en.approvalCommand });
    expect(block.textContent).toBe(command);
    expect(block.querySelector('bdi')).toBeNull();
  });

  it.each<[RiskClass, string]>([
    ['shell', en.riskShell],
    ['file_write', en.riskFileWrite],
    ['password', en.riskPassword],
    ['payment', en.riskPayment],
    ['app_launch', en.riskAppLaunch],
  ])('names the %s risk class', (risk, label) => {
    renderCard({ risk });
    expect(screen.getByText(label)).toHaveAttribute('data-risk', risk);
  });

  it('names the bot that asks, and the yes button says what happens', () => {
    renderCard({ who: 'Operator' });
    expect(screen.getByRole('region', { name: 'Operator wants to run this command' })).toBeInTheDocument();
    expect(screen.getByRole('button', YES)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.approvalApprove })).toBeNull();
  });

  it('says the amount on the button when it is given one', () => {
    renderCard({ title: 'Buy northlight.studio?', action: 'Buy for $11.28' });
    expect(screen.getByRole('region', { name: 'Buy northlight.studio?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Buy for $11.28' })).toBeInTheDocument();
  });

  it('a tool it has no words for is still named, and the button is a plain Allow', () => {
    renderCard({ tool: 'some_new_tool', risk: null });
    expect(screen.getByRole('region', { name: askOf('some_new_tool') })).toHaveTextContent('some new tool');
    expect(screen.getByRole('button', { name: en.approvalApprove })).toBeInTheDocument();
  });

  it('says in words what a step does inside an app, since the title only names the app', () => {
    renderCard({ tool: 'mcp__stripe__create_refund', risk: null, command: '{"charge":"ch_1"}', alwaysScope: { kind: 'tool', tool: 'mcp__stripe__create_refund', value: '' }, onAlwaysAllow: vi.fn() });
    const card = screen.getByRole('region', { name: askOf('mcp__stripe__create_refund') });
    expect(within(card).getByText(en.approvalStep.replace('{step}', 'create refund'))).toBeVisible();
    expect(card).toHaveTextContent('a step in Stripe (create refund)');
    expect(card).not.toHaveTextContent('mcp__');
  });

  it('gives the buttons screen-reader names', () => {
    renderCard();
    expect(screen.getByRole('button', YES)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.approvalDeny })).toBeInTheDocument();
  });

  it('puts focus on Deny when it appears', () => {
    renderCard();
    expect(screen.getByRole('button', { name: en.approvalDeny })).toHaveFocus();
  });

  it('does nothing on Enter, on either button', async () => {
    const { user, onApprove, onDeny } = renderCard();
    await user.keyboard('{Enter}');
    screen.getByRole('button', YES).focus();
    await user.keyboard('{Enter}');
    expect(onApprove).not.toHaveBeenCalled();
    expect(onDeny).not.toHaveBeenCalled();
  });

  it('Deny fires onDeny once, even when pressed twice', async () => {
    const { user, onApprove, onDeny } = renderCard();
    const deny = screen.getByRole('button', { name: en.approvalDeny });
    await user.click(deny);
    await user.click(deny);
    expect(onDeny).toHaveBeenCalledTimes(1);
    expect(onApprove).not.toHaveBeenCalled();
  });

  it('Approve fires onApprove once, and Deny is ignored after a decision', async () => {
    const { user, onApprove, onDeny } = renderCard();
    await user.click(screen.getByRole('button', YES));
    await user.click(screen.getByRole('button', YES));
    await user.click(screen.getByRole('button', { name: en.approvalDeny }));
    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(onDeny).not.toHaveBeenCalled();
    for (const name of [YES.name, en.approvalDeny]) {
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-disabled', 'true');
    }
  });

  it('Space still works from the keyboard once the card has settled', async () => {
    vi.useFakeTimers();
    try {
      const { onDeny } = renderCard();
      const user = userEvent.setup({ delay: null, advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
      act(() => vi.advanceTimersByTime(KEY_GUARD_MS));
      await pressUnderFakeTimers(user, ' ');
      expect(onDeny).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows no reason when the tool has no known risk class', () => {
    renderCard({ risk: null });
    expect(document.querySelector('.approval-risk')).toBeNull();
    expect(screen.getByRole('button', { name: en.approvalDeny })).toHaveFocus();
  });

  it('matches the snapshot', () => {
    const { container } = renderCard();
    // useId values depend on test order, so they are replaced before comparing.
    const card = container.firstElementChild?.cloneNode(true) as Element;
    for (const el of [card, ...card.querySelectorAll('*')]) {
      for (const attr of ['id', 'aria-labelledby', 'aria-controls']) if (el.hasAttribute(attr)) el.setAttribute(attr, 'ID');
    }
    expect(card).toMatchSnapshot();
  });
});

describe('ApprovalCard with a long command', () => {
  const LINE = 20;
  const styled = window.getComputedStyle.bind(window);
  /** jsdom lays nothing out: a box `lines` high, in lines of 20 px. */
  const layOut = (lines: number) => {
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(lines * LINE + 16);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el) => {
      const style = styled(el);
      return el.classList.contains('approval-command')
        ? ({ lineHeight: `${LINE}px`, paddingBlockStart: '8px', paddingBlockEnd: '8px', getPropertyValue: (name: string) => (name === '--lines' ? '8' : '') } as unknown as CSSStyleDeclaration)
        : style;
    });
  };
  afterEach(() => vi.restoreAllMocks());

  it('says how many lines are out of sight, and shows them on a press', async () => {
    layOut(28);
    const { user, onApprove, onDeny } = renderCard();
    const more = screen.getByRole('button', { name: en.approvalMoreLines.replace('{n}', '20') });
    const box = screen.getByRole('region', { name: en.approvalCommand });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    expect(more).toHaveAttribute('aria-controls', box.id);
    expect(box).toHaveAttribute('data-fold', 'shut');
    expect(box).toHaveTextContent(COMMAND);
    await user.click(more);
    expect(box).toHaveAttribute('data-fold', 'open');
    expect(screen.getByRole('button', { name: en.approvalFewerLines })).toHaveAttribute('aria-expanded', 'true');
    expect(onApprove).not.toHaveBeenCalled();
    expect(onDeny).not.toHaveBeenCalled();
  });

  it.each([1, 9])('folds nothing when all %i lines fit', (lines) => {
    layOut(lines);
    renderCard();
    expect(screen.getAllByRole('button')).toHaveLength(2);
    expect(screen.getByRole('region', { name: en.approvalCommand })).not.toHaveAttribute('data-fold');
  });
});

describe('ApprovalCard after a decision (P1-F2b)', () => {
  it.each([
    ['denied', recordOf('Bash', 'approvalDenied')],
    ['approved', recordOf('Bash', 'approvalApproved')],
    ['expired', recordOf('Bash', 'approvalExpired')],
  ] as const)('a %s card is a short record: what was asked, how it ended, and nothing left to press', (decision, text) => {
    const { container } = renderCard({ decision });
    const card = screen.getByRole('region', { name: text });
    expect(card).toHaveAttribute('data-decision', decision);
    expect(within(card).getByRole('region', { name: en.approvalCommand })).toHaveTextContent(COMMAND);
    expect(within(card).queryByRole('button')).toBeNull();
    // A card that is already settled never pulls focus away from the prompt.
    expect(container.contains(document.activeElement)).toBe(false);
  });

  it('locks both buttons while the decision is on its way, with no outcome shown yet', async () => {
    const { user, onApprove } = renderCard({ busy: true });
    const card = screen.getByRole('region', CARD);
    expect(card).not.toHaveAttribute('data-decision');
    expect(screen.getByRole('button', YES)).toHaveAttribute('aria-disabled', 'true');
    await user.click(screen.getByRole('button', YES));
    expect(onApprove).not.toHaveBeenCalled();
  });

  it('leaves data-decision off while the card waits', () => {
    renderCard();
    expect(screen.getByRole('region', CARD)).not.toHaveAttribute('data-decision');
    expect(screen.getByRole('button', { name: en.approvalDeny })).not.toHaveAttribute('aria-disabled');
  });
});

describe('ApprovalCard from anywhere in its chat', () => {
  const arm = () => new Promise((r) => setTimeout(r, KEY_GUARD_MS + 30));
  /** A chat as the card sees it: a message box and the card, in one scope. */
  function renderInChat(words: string, props: Partial<Parameters<typeof ApprovalCard>[0]> = {}) {
    const onApprove = vi.fn();
    const onDeny = vi.fn();
    const chat = (shown: boolean) => (
      <div data-approval-scope="">
        <div className="chat-composer">
          <textarea aria-label="box" defaultValue={words} />
        </div>
        {shown && <ApprovalCard tool="Bash" command={COMMAND} risk="shell" onApprove={onApprove} onDeny={onDeny} {...props} />}
      </div>
    );
    const view = render(chat(false));
    const box = screen.getByRole('textbox', { name: 'box' }) as HTMLTextAreaElement;
    box.focus();
    box.setSelectionRange(3, 3);
    view.rerender(chat(true));
    return { ...view, box, onApprove, onDeny, user: userEvent.setup() };
  }

  it('leaves the cursor where the person is typing', () => {
    const { box } = renderInChat('half a thought');
    expect(box).toHaveFocus();
    expect(box.selectionStart).toBe(3);
    expect(box).toHaveValue('half a thought');
  });

  it('leaves the cursor in an empty message box too: a sentence begun as it arrives answers nothing', async () => {
    const { user, box, onApprove, onDeny } = renderInChat('');
    expect(box).toHaveFocus();
    await user.keyboard('yes ');
    await arm();
    await user.keyboard('run it');
    expect(box).toHaveValue('yes run it');
    expect(onDeny).not.toHaveBeenCalled();
    expect(onApprove).not.toHaveBeenCalled();
  });

  it('Ctrl+Enter allows once from an empty message box, plain Enter does nothing', async () => {
    const { user, onApprove, onDeny } = renderInChat('');
    await arm();
    await user.keyboard('{Enter}');
    expect(onApprove).not.toHaveBeenCalled();
    await user.keyboard('{Control>}{Enter}{/Control}');
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(onDeny).not.toHaveBeenCalled();
  });

  it('Ctrl+Enter from a box that holds words is about the words: it allows nothing', async () => {
    const { user, onApprove, onDeny } = renderInChat('wait, do not');
    await arm();
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(onApprove).not.toHaveBeenCalled();
    expect(onDeny).not.toHaveBeenCalled();
    screen.getByRole('button', { name: en.approvalDeny }).focus();
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(onApprove).toHaveBeenCalledTimes(1);
  });

  it('Esc declines, and the chat does not hear it as Stop', async () => {
    const heard = vi.fn();
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') heard(e.defaultPrevented);
    };
    window.addEventListener('keydown', onKey);
    try {
      const { user, onDeny } = renderInChat('half a thought');
      await arm();
      await user.keyboard('{Escape}');
      expect(onDeny).toHaveBeenCalledTimes(1);
      expect(heard).toHaveBeenCalledWith(true);
    } finally {
      window.removeEventListener('keydown', onKey);
    }
  });

  it('Ctrl+Enter and Esc decide nothing as the card appears, and nothing after a menu used the key', async () => {
    const { user, onApprove, onDeny, box } = renderInChat('half a thought');
    await user.keyboard('{Control>}{Enter}{/Control}{Escape}');
    await arm();
    box.addEventListener('keydown', (e) => e.preventDefault());
    await user.keyboard('{Escape}');
    expect(onApprove).not.toHaveBeenCalled();
    expect(onDeny).not.toHaveBeenCalled();
  });

  it('still answers after a click on plain text, which leaves the focus on the page', async () => {
    const { user, onDeny } = renderInChat('');
    await arm();
    (document.activeElement as HTMLElement).blur();
    expect(document.body).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(onDeny).toHaveBeenCalledTimes(1);
  });

  it.each(['hidden', 'inert', 'dialog'])('hears no key on the page while its chat is not the view on show (%s)', async (how) => {
    const { user, onApprove, onDeny, container } = renderInChat('');
    await arm();
    (document.activeElement as HTMLElement).blur();
    if (how === 'dialog') {
      const dialog = document.createElement('div');
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      container.append(dialog);
    } else container.setAttribute(how, '');
    await user.keyboard('{Escape}{Control>}{Enter}{/Control}');
    container.removeAttribute(how);
    expect(onDeny).not.toHaveBeenCalled();
    expect(onApprove).not.toHaveBeenCalled();
  });

  it('hears no key pressed in another part of the window', async () => {
    const { user, onDeny, container } = renderInChat('');
    await arm();
    const other = document.createElement('button');
    container.append(other);
    other.focus();
    await user.keyboard('{Escape}');
    expect(onDeny).not.toHaveBeenCalled();
  });
});

describe('ApprovalCard key guard (P1-F2b)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const setup = () => {
    const utils = renderCard();
    const user = userEvent.setup({ delay: null, advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    const deny = screen.getByRole('button', { name: en.approvalDeny });
    return { ...utils, user, deny };
  };

  it('ignores keys for about 300 ms after it appears', () => {
    expect(KEY_GUARD_MS).toBeGreaterThanOrEqual(250);
    expect(KEY_GUARD_MS).toBeLessThanOrEqual(400);
  });

  it('a Space pressed and released right after mount decides nothing', async () => {
    const { user, onApprove, onDeny } = setup();
    await pressUnderFakeTimers(user, ' ');
    expect(onDeny).not.toHaveBeenCalled();
    expect(onApprove).not.toHaveBeenCalled();
  });

  it('a Space held from the prompt through mount decides nothing when released later', async () => {
    const { user, onDeny, deny } = setup();
    await pressUnderFakeTimers(user, '[Space>]');
    act(() => vi.advanceTimersByTime(KEY_GUARD_MS + 200));
    for (let i = 0; i < 5; i += 1) fireEvent.keyDown(deny, { key: ' ', code: 'Space', repeat: true });
    await pressUnderFakeTimers(user, '[/Space]');
    expect(onDeny).not.toHaveBeenCalled();
    expect(deny).not.toHaveAttribute('aria-disabled');
  });

  it('auto-repeat from a key that went down before the card existed decides nothing', () => {
    const { onDeny, deny } = setup();
    act(() => vi.advanceTimersByTime(KEY_GUARD_MS + 50));
    const down = fireEvent.keyDown(deny, { key: ' ', code: 'Space', repeat: true });
    const up = fireEvent.keyUp(deny, { key: ' ', code: 'Space' });
    expect(down).toBe(false);
    expect(up).toBe(false);
    fireEvent.click(deny, { detail: 0 });
    expect(onDeny).not.toHaveBeenCalled();
  });

  it('a keyboard click during the guard decides nothing, a mouse click still does', () => {
    const { onDeny, deny } = setup();
    fireEvent.click(deny, { detail: 0 });
    expect(onDeny).not.toHaveBeenCalled();
    fireEvent.click(deny, { detail: 1 });
    expect(onDeny).toHaveBeenCalledTimes(1);
  });

  it('a fresh Space after the guard decides once', async () => {
    const { user, onDeny } = setup();
    act(() => vi.advanceTimersByTime(KEY_GUARD_MS));
    await pressUnderFakeTimers(user, ' ');
    expect(onDeny).toHaveBeenCalledTimes(1);
  });
});

// jsdom does no layout, so the 360px and colour rules are checked on the CSS itself.
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const css = read('src/styles/approval.css').replace(/\/\*[\s\S]*?\*\//g, '');
const tokens = read('src/styles/tokens.css');
const main = read('src/main.tsx');
const rule = (selector: string) => {
  const at = css.indexOf(`${selector} {`);
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
};

describe('ApprovalCard layout at 360px', () => {
  it('is loaded by the app', () => {
    expect(main).toContain("import './styles/approval.css'");
  });

  it('cuts a folded command in the middle of a line, so it reads as going on', () => {
    expect(rule(".approval-command[data-fold='shut']")).toMatch(/var\(--lines\) \+ 0\.\d+/);
  });

  it('wraps a long command instead of pushing the card wider', () => {
    const pre = rule('.approval-command');
    expect(pre).toMatch(/white-space:\s*pre-wrap/);
    expect(pre).toMatch(/overflow-wrap:\s*anywhere/);
    expect(pre).toMatch(/text-align:\s*start/);
  });

  it('lets the card shrink and the buttons wrap', () => {
    expect(rule('.approval-card')).toMatch(/min-inline-size:\s*0/);
    expect(rule('.approval-card')).toMatch(/max-inline-size:\s*100%/);
    expect(rule('.approval-actions')).toMatch(/flex-wrap:\s*wrap/);
  });

  it('sets no fixed width wider than 360px', () => {
    for (const m of css.matchAll(/(?:inline-size|width):\s*(\d+)px/g)) {
      expect(Number(m[1])).toBeLessThanOrEqual(360);
    }
  });
});

describe('ApprovalCard colours', () => {
  const token = (block: string, name: string) => new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(block)?.[1] ?? '';
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
  };
  const contrast = (a: string, b: string) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
  };
  it('the reason, the lines under it and the command text pass 4.5:1', () => {
    const block = tokens.slice(tokens.indexOf(':root {'));
    // The reason and the lines sit on the card's own fill; the command has a fill of its own.
    const pairs = [['.approval-risk', '.approval-card'], ['.approval-line', '.approval-card'], ['.approval-command', '.approval-command']] as const;
    for (const [selector, surface] of pairs) {
      const fg = /(?:^|[\s;{])color:\s*var\(--([\w-]+)\)/.exec(rule(selector))?.[1];
      const bg = /background:\s*var\(--([\w-]+)\)/.exec(rule(surface))?.[1];
      expect(fg && bg, selector).toBeTruthy();
      expect(contrast(token(block, fg ?? ''), token(block, bg ?? '')), `${selector} on ${surface}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
