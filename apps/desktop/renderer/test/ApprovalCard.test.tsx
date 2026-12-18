import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider, type Locale } from '../src/i18n';
import { ApprovalCard, KEY_GUARD_MS, type RiskClass } from '../src/approval/ApprovalCard';
import ar from '../src/i18n/ar.json';

const COMMAND = 'Remove-Item -Recurse -Force "C:\\Users\\Ahmad\\Downloads\\old"';

function renderCard(
  props: Partial<Parameters<typeof ApprovalCard>[0]> = {},
  locale: Locale = 'ar',
) {
  const onApprove = vi.fn();
  const onDeny = vi.fn();
  const utils = render(
    <I18nProvider locale={locale}>
      <ApprovalCard tool="Bash" command={COMMAND} risk="shell" onApprove={onApprove} onDeny={onDeny} {...props} />
    </I18nProvider>,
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
  it('is a region named in Arabic that shows the tool, the risk class and the command', () => {
    renderCard();
    const card = screen.getByRole('region', { name: ar.approvalTitle });
    expect(within(card).getByText('Bash')).toHaveAttribute('dir', 'ltr');
    expect(within(card).getByText('يشغّل أمرًا على جهازك')).toHaveAttribute('data-risk', 'shell');
    const block = within(card).getByRole('region', { name: 'الخطوة' });
    expect(block.tagName).toBe('PRE');
    expect(block).toHaveAttribute('dir', 'ltr');
    expect(block).toHaveTextContent(COMMAND);
  });

  it('keeps the command text exactly as given, with no bidi markup inside it', () => {
    const command = 'echo "مرحبا world" > C:\\temp\\x.txt && del /q *.tmp';
    renderCard({ command });
    const block = screen.getByRole('region', { name: 'الخطوة' });
    expect(block.textContent).toBe(command);
    expect(block.querySelector('bdi')).toBeNull();
  });

  it.each<[RiskClass, string]>([
    ['shell', 'يشغّل أمرًا على جهازك'],
    ['file_write', 'يكتب في ملف خارج المجلدات المسموحة'],
    ['password', 'يكتب كلمة مرور'],
    ['payment', 'يفتح صفحة دفع'],
    ['app_launch', 'يفتح برنامجًا'],
  ])('names the %s risk class in Arabic', (risk, label) => {
    renderCard({ risk });
    expect(screen.getByText(label)).toHaveAttribute('data-risk', risk);
  });

  it('labels the risk row with the reason it asks, not a bare "risk type"', () => {
    renderCard();
    expect(screen.getByText('السبب').tagName).toBe('DT');
    expect(screen.queryByText('نوع الخطر')).toBeNull();
  });

  it('gives the buttons Arabic screen-reader names', () => {
    renderCard();
    expect(screen.getByRole('button', { name: 'اسمح' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ارفض' })).toBeInTheDocument();
  });

  it('uses English names in the English locale', () => {
    renderCard({}, 'en');
    expect(screen.getByRole('region', { name: 'The bot is asking for your approval' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Allow' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Deny' })).toBeInTheDocument();
    expect(screen.getByText('Terminal command')).toBeInTheDocument();
  });

  it('puts focus on Deny when it appears', () => {
    renderCard();
    expect(screen.getByRole('button', { name: 'ارفض' })).toHaveFocus();
  });

  it('does nothing on Enter, on either button', async () => {
    const { user, onApprove, onDeny } = renderCard();
    await user.keyboard('{Enter}');
    screen.getByRole('button', { name: 'اسمح' }).focus();
    await user.keyboard('{Enter}');
    expect(onApprove).not.toHaveBeenCalled();
    expect(onDeny).not.toHaveBeenCalled();
  });

  it('Deny fires onDeny once, even when pressed twice', async () => {
    const { user, onApprove, onDeny } = renderCard();
    const deny = screen.getByRole('button', { name: 'ارفض' });
    await user.click(deny);
    await user.click(deny);
    expect(onDeny).toHaveBeenCalledTimes(1);
    expect(onApprove).not.toHaveBeenCalled();
  });

  it('Approve fires onApprove once, and Deny is ignored after a decision', async () => {
    const { user, onApprove, onDeny } = renderCard();
    await user.click(screen.getByRole('button', { name: 'اسمح' }));
    await user.click(screen.getByRole('button', { name: 'اسمح' }));
    await user.click(screen.getByRole('button', { name: 'ارفض' }));
    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(onDeny).not.toHaveBeenCalled();
    for (const name of ['اسمح', 'ارفض']) {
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

  it('shows no reason row when the tool has no known risk class', () => {
    renderCard({ risk: null });
    expect(screen.queryByText('السبب')).toBeNull();
    expect(document.querySelector('.approval-risk')).toBeNull();
    expect(screen.getByRole('button', { name: 'ارفض' })).toHaveFocus();
  });

  it.each(['dark', 'light'])('matches the %s theme snapshot', (theme) => {
    document.documentElement.setAttribute('data-theme', theme);
    const { container } = renderCard();
    // useId values depend on test order, so they are replaced before comparing.
    const card = container.firstElementChild?.cloneNode(true) as Element;
    for (const el of [card, ...card.querySelectorAll('*')]) {
      for (const attr of ['id', 'aria-labelledby']) if (el.hasAttribute(attr)) el.setAttribute(attr, 'ID');
    }
    expect(card).toMatchSnapshot();
  });
});

describe('ApprovalCard after a decision (P1-F2b)', () => {
  it.each([
    ['denied', 'رفضت هذه الخطوة، فلم تُنفَّذ.'],
    ['approved', 'سمحت بهذه الخطوة.'],
    ['expired', ar.approvalExpired],
  ] as const)('marks a %s card, says so, and locks both buttons', async (decision, text) => {
    const { user, onApprove, onDeny, container } = renderCard({ decision });
    const card = screen.getByRole('region', { name: ar.approvalTitle });
    expect(card).toHaveAttribute('data-decision', decision);
    expect(within(card).getByText(text)).toBeInTheDocument();
    for (const name of ['اسمح', 'ارفض']) {
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-disabled', 'true');
    }
    // A card that is already settled never pulls focus away from the prompt.
    expect(container.contains(document.activeElement)).toBe(false);
    await user.click(screen.getByRole('button', { name: 'اسمح' }));
    await user.click(screen.getByRole('button', { name: 'ارفض' }));
    expect(onApprove).not.toHaveBeenCalled();
    expect(onDeny).not.toHaveBeenCalled();
  });

  it('uses English outcome copy in the English locale', () => {
    renderCard({ decision: 'denied' }, 'en');
    expect(screen.getByText("You denied this step, so it didn't run.")).toBeInTheDocument();
  });

  it('locks both buttons while the decision is on its way, with no outcome shown yet', async () => {
    const { user, onApprove } = renderCard({ busy: true });
    const card = screen.getByRole('region', { name: ar.approvalTitle });
    expect(card).not.toHaveAttribute('data-decision');
    expect(screen.getByRole('button', { name: 'اسمح' })).toHaveAttribute('aria-disabled', 'true');
    await user.click(screen.getByRole('button', { name: 'اسمح' }));
    expect(onApprove).not.toHaveBeenCalled();
  });

  it('leaves data-decision off while the card waits', () => {
    renderCard();
    expect(screen.getByRole('region', { name: ar.approvalTitle })).not.toHaveAttribute('data-decision');
    expect(screen.getByRole('button', { name: 'ارفض' })).not.toHaveAttribute('aria-disabled');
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
    const deny = screen.getByRole('button', { name: 'ارفض' });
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

// jsdom does no layout, so the 360px and theme rules are checked on the CSS itself.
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

describe('ApprovalCard colours in both themes', () => {
  const theme = (name: string) => {
    const themed = new RegExp(`\\[data-theme='${name}'\\]\\s*\\{([^}]*)\\}`).exec(tokens)?.[1] ?? '';
    const aliases = /\[data-theme\]\s*\{([^}]*)\}/.exec(tokens)?.[1] ?? '';
    return new Map([...themed.concat(aliases).matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, key, value]) => [key, value]));
  };
  const token = (block: ReturnType<typeof theme>, name: string) => {
    const seen = new Set<string>();
    while (!seen.has(name)) {
      seen.add(name);
      const value = block.get(name)?.trim() ?? '';
      if (/^#[0-9a-f]{6}$/i.test(value)) return value;
      name = /^var\(--([\w-]+)\)$/.exec(value)?.[1] ?? '';
    }
    throw new Error(`Expected a hex color for ${[...seen].join(' → ')}`);
  };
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
  const pair = (selector: string) => {
    const r = rule(selector);
    return [/(?:^|[\s;{])color:\s*var\(--([\w-]+)\)/.exec(r)?.[1], /background:\s*var\(--([\w-]+)\)/.exec(r)?.[1]];
  };

  it.each(['dark', 'light'])('risk badge and command text pass 4.5:1 in %s', (name) => {
    const block = theme(name);
    for (const selector of ['.approval-risk', '.approval-command']) {
      const [fg, bg] = pair(selector);
      expect(fg && bg, selector).toBeTruthy();
      expect(contrast(token(block, fg ?? ''), token(block, bg ?? '')), selector).toBeGreaterThanOrEqual(4.5);
    }
  });
});
