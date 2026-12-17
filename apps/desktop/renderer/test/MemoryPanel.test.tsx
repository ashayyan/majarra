import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { I18nProvider, type Locale } from '../src/i18n';
import { MemoryPanel } from '../src/memory/MemoryPanel';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_MEMORY, type MockBridgeOptions } from '../src/mockBridge';
import { setRecordedDraft } from '../src/skills/recorded-draft';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';

/** The value, or a failed test when it is missing. */
function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('missing test value');
  return value;
}

const USER_FACTS = SAMPLE_MEMORY.filter((f) => f.scope === 'user' && f.supersededBy === null);
const RESEARCHER = must(SAMPLE_BOTS[1]);
const GENERAL = must(SAMPLE_BOTS[0]);

/** An opener button, the panel mounted while open: the way App uses it. */
function Harness({ bridge, locale = 'en' }: { bridge: MajarraBridge; locale?: Locale }) {
  const [open, setOpen] = useState(false);
  return (
    <I18nProvider locale={locale}>
      <button type="button" onClick={() => setOpen(true)}>
        opener
      </button>
      {open && <MemoryPanel bridge={bridge} onClose={() => setOpen(false)} />}
    </I18nProvider>
  );
}

async function openPanel(options: MockBridgeOptions = {}, locale: Locale = 'en') {
  const mock = createMockBridge(options);
  // The mock is frozen: watch its calls through a wrapper.
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  const user = userEvent.setup();
  render(<Harness bridge={bridge} locale={locale} />);
  await user.click(screen.getByRole('button', { name: 'opener' }));
  const dialog = await screen.findByRole('dialog', { name: 'What Majarra remembers' });
  await within(dialog).findByText(must(USER_FACTS[0]).text);
  return { user, dialog, invoke };
}

/** The remembered facts, top level only (earlier versions nest their own list). */
const facts = (dialog: HTMLElement) =>
  Array.from(within(dialog).getByRole('list', { name: 'Remembered' }).children) as HTMLElement[];

describe('P2-F3 memory panel: view', () => {
  it('is a modal dialog that starts on You, lists user facts newest first, each in its own direction', async () => {
    const { dialog } = await openPanel();
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    const you = within(dialog).getByRole('tab', { name: 'You' });
    expect(you).toHaveAttribute('aria-selected', 'true');
    expect(you).toHaveFocus();
    const items = facts(dialog);
    expect(items.map((li) => li.querySelector('.fact-text')?.textContent)).toEqual(USER_FACTS.map((f) => f.text));
    for (const li of items) expect(li.querySelector('.fact-text')).toHaveAttribute('dir', 'auto');
    expect(within(dialog).getByText('Every bot reads these before it answers you.')).toBeInTheDocument();
  });

  it('offers each bot as a tab with its planet and name, and arrows move between scopes', async () => {
    const { dialog, user } = await openPanel();
    const tabs = within(within(dialog).getByRole('tablist', { name: 'Show memory for' })).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['You', ...SAMPLE_BOTS.map((b) => b.name)]);
    expect(must(tabs[2]).querySelector('.sprite-planet--oasis')).not.toBeNull();
    // LTR: ArrowRight is next. Roving tabindex: only the selected tab is a tab stop.
    await user.keyboard('{ArrowRight}{ArrowRight}');
    const researcher = within(dialog).getByRole('tab', { name: RESEARCHER.name });
    expect(researcher).toHaveFocus();
    expect(researcher).toHaveAttribute('aria-selected', 'true');
    expect(tabs.filter((t) => t.tabIndex === 0)).toEqual([researcher]);
    const own = must(SAMPLE_MEMORY.find((f) => f.botId === RESEARCHER.id));
    expect(await within(dialog).findByText(own.text)).toBeInTheDocument();
    expect(within(dialog).queryByText(must(USER_FACTS[0]).text)).toBeNull();
    await user.keyboard('{Home}');
    expect(within(dialog).getByRole('tab', { name: 'You' })).toHaveFocus();
  });

  it('mirrors the arrows in Arabic (RTL): ArrowLeft is next', async () => {
    const bridge = createMockBridge();
    const user = userEvent.setup();
    render(<Harness bridge={bridge} locale="ar" />);
    await user.click(screen.getByRole('button', { name: 'opener' }));
    const dialog = await screen.findByRole('dialog', { name: 'ما تتذكره مجرة' });
    await within(dialog).findByText(must(USER_FACTS[0]).text);
    await user.keyboard('{ArrowLeft}');
    expect(within(dialog).getByRole('tab', { name: GENERAL.name })).toHaveFocus();
  });

  it('greets an empty scope in Suhail voice and names the bot', async () => {
    const { dialog, user } = await openPanel();
    await user.click(within(dialog).getByRole('tab', { name: GENERAL.name }));
    expect(
      await within(dialog).findByText(`${GENERAL.name} has nothing of its own to remember yet. What you add here, only ${GENERAL.name} reads.`),
    ).toBeInTheDocument();
  });

  it('shows a retry note when the list fails, in Suhail voice', async () => {
    const bridge = createMockBridge({ fail: { 'memory.list': 'INTERNAL' } });
    const user = userEvent.setup();
    render(<Harness bridge={bridge} />);
    await user.click(screen.getByRole('button', { name: 'opener' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("I couldn't read the memory. Try again.");
    expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('P2-F3 memory panel: add', () => {
  it('adds a fact with Enter, shows it first and says so', async () => {
    const { dialog, user, invoke } = await openPanel();
    const box = within(dialog).getByRole('textbox', { name: 'Something to remember' });
    expect(box).toHaveAttribute('dir', 'auto');
    await user.type(box, 'Prefers metric units{Enter}');
    await waitFor(() => expect(facts(dialog)[0]).toHaveTextContent('Prefers metric units'));
    expect(invoke).toHaveBeenCalledWith('memory.add', { scope: 'user', text: 'Prefers metric units' });
    expect(box).toHaveValue('');
    expect(within(dialog).getByRole('status')).toHaveTextContent('Remembered.');
  });

  it('adds to the selected bot only', async () => {
    const { dialog, user, invoke } = await openPanel();
    await user.click(within(dialog).getByRole('tab', { name: GENERAL.name }));
    await user.type(within(dialog).getByRole('textbox', { name: 'Something to remember' }), 'Uses pnpm{Enter}');
    await within(dialog).findByText('Uses pnpm');
    expect(invoke).toHaveBeenCalledWith('memory.add', { scope: 'bot', botId: GENERAL.id, text: 'Uses pnpm' });
  });

  it('refuses blank text without a call and keeps the words after a failure', async () => {
    const { dialog, user, invoke } = await openPanel({ fail: { 'memory.add': 'INTERNAL' } });
    const box = within(dialog).getByRole('textbox', { name: 'Something to remember' });
    await user.type(box, '   {Enter}');
    expect(within(dialog).getByText('Write something first.')).toBeInTheDocument();
    expect(invoke).not.toHaveBeenCalledWith('memory.add', expect.anything());
    await user.clear(box);
    await user.type(box, 'Likes tea{Enter}');
    expect(await within(dialog).findByRole('alert')).toHaveTextContent("I couldn't save that.");
    expect(box).toHaveValue('Likes tea');
  });
});

describe('P2-F3 memory panel: edit', () => {
  it('edits in place: the new wording replaces the old, which stays as an earlier version', async () => {
    const { dialog, user, invoke } = await openPanel();
    const target = must(USER_FACTS[1]);
    const item = must(facts(dialog)[1]);
    await user.click(within(item).getByRole('button', { name: 'Edit' }));
    const box = within(dialog).getByRole('textbox', { name: 'Edit this memory' });
    expect(box).toHaveFocus();
    expect(box).toHaveValue(target.text);
    expect(within(dialog).getByText(/keeps the old wording as an earlier version/)).toBeInTheDocument();
    await user.clear(box);
    await user.type(box, 'Works in Dubai time (UTC+4){Enter}');
    await within(dialog).findByText('Works in Dubai time (UTC+4)');
    expect(invoke).toHaveBeenCalledWith('memory.update', { id: target.id, text: 'Works in Dubai time (UTC+4)' });
    expect(within(dialog).queryByText(target.text)).toBeNull();

    await user.click(within(dialog).getByRole('checkbox', { name: 'Show earlier versions' }));
    await within(dialog).findAllByRole('list', { name: 'Earlier versions' });
    const edited = must(facts(dialog).find((li) => li.querySelector('.fact-text')?.textContent === 'Works in Dubai time (UTC+4)'));
    const earlier = within(edited).getByRole('list', { name: 'Earlier versions' });
    expect(within(earlier).getByText(target.text)).toHaveAttribute('dir', 'auto');
    expect(invoke).toHaveBeenCalledWith('memory.list', { scope: 'user', includeSuperseded: true });
  });

  it('Escape cancels the edit, not the panel, and gives focus back to Edit', async () => {
    const { dialog, user, invoke } = await openPanel();
    const edit = within(must(facts(dialog)[0])).getByRole('button', { name: 'Edit' });
    await user.click(edit);
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(within(dialog).queryByRole('textbox', { name: 'Edit this memory' })).toBeNull();
    expect(within(must(facts(dialog)[0])).getByRole('button', { name: 'Edit' })).toHaveFocus();
    expect(invoke).not.toHaveBeenCalledWith('memory.update', expect.anything());
  });

  it('says plainly when the fact is gone (NOT_FOUND) and reloads the list', async () => {
    const { dialog, user, invoke } = await openPanel({ fail: { 'memory.update': 'NOT_FOUND' } });
    await user.click(within(must(facts(dialog)[0])).getByRole('button', { name: 'Edit' }));
    await user.type(within(dialog).getByRole('textbox', { name: 'Edit this memory' }), ' now{Enter}');
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      "That memory changed or was forgotten somewhere else. Here's the list as it is now.",
    );
    expect(invoke.mock.calls.filter(([c]) => c === 'memory.list').length).toBeGreaterThanOrEqual(2);
  });
});

describe('P2-F3 memory panel: forget', () => {
  it('asks first, says every earlier version goes and there is no undo, then forgets', async () => {
    const { dialog, user, invoke } = await openPanel();
    const target = must(USER_FACTS[0]);
    await user.click(within(must(facts(dialog)[0])).getByRole('button', { name: 'Edit' }));
    await user.click(within(must(facts(dialog)[0])).getByRole('button', { name: 'Forget' }));
    const confirm = within(dialog).getByRole('group', { name: 'Forget this for good?' });
    expect(confirm).toHaveTextContent("I'll delete it and every earlier version of it. There's no undo.");
    // Safe looks calm: the safe choice has focus.
    expect(within(confirm).getByRole('button', { name: 'Keep it' })).toHaveFocus();
    await user.click(within(confirm).getByRole('button', { name: 'Forget for good' }));
    await waitFor(() => expect(within(dialog).queryByText(target.text)).toBeNull());
    expect(invoke).toHaveBeenCalledWith('memory.forget', { id: target.id });
    expect(within(dialog).getByRole('status')).toHaveTextContent("Forgotten, with every earlier version.");
    // Focus lands on the next fact, never on the body.
    expect(within(must(facts(dialog)[0])).getByRole('button', { name: 'Edit' })).toHaveFocus();
  });

  it('Keep it and Escape go back to the edit, its unsaved wording kept, focus on Forget', async () => {
    const { dialog, user, invoke } = await openPanel();
    const item = () => must(facts(dialog)[0]);
    const box = () => within(item()).getByRole('textbox', { name: 'Edit this memory' });
    const forget = () => within(item()).getByRole('button', { name: 'Forget' });
    await user.click(within(item()).getByRole('button', { name: 'Edit' }));
    await user.clear(box());
    await user.type(box(), 'New words');
    await user.click(forget());
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(forget()).toHaveFocus();
    expect(box()).toHaveValue('New words');
    await user.keyboard('{Enter}');
    await user.keyboard('{Enter}'); // Enter on "Keep it", which has focus.
    expect(forget()).toHaveFocus();
    expect(box()).toHaveValue('New words');
    await user.keyboard('{Escape}');
    expect(within(item()).getByRole('button', { name: 'Edit' })).toHaveFocus();
    expect(invoke).not.toHaveBeenCalledWith('memory.forget', expect.anything());
  });

  it('a fact shows one text button, Edit, beside the Always read pin icon; Forget waits inside Edit (UX-11)', async () => {
    const { dialog } = await openPanel();
    const buttons = within(must(facts(dialog)[0])).getAllByRole('button');
    expect(buttons.map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Always read', 'Edit']);
    expect(buttons[0]?.textContent).toBe('');
  });
});

describe('P2-F3 memory panel: keyboard and close', () => {
  it('Escape closes and gives focus back to the opener', async () => {
    const { user } = await openPanel();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'opener' })).toHaveFocus();
  });

  it('keeps Tab inside the dialog', async () => {
    const { dialog, user } = await openPanel();
    for (let i = 0; i < 30; i++) {
      await user.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
    await user.tab({ shift: true });
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it('the close button names itself and closes', async () => {
    const { dialog, user } = await openPanel();
    const closeButton = within(dialog).getByRole('button', { name: 'Close' });
    expect(closeButton).toHaveAttribute('aria-keyshortcuts', 'Escape');
    await user.click(closeButton);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'opener' })).toHaveFocus();
  });
});

describe('P8-B1 memory panel: always read', () => {
  const id = (n: number) => `7a2d4c1e-0b3f-4e5a-8c6d-1e2f3a4b5c${String(n).padStart(2, '0')}`;
  const base = { scope: 'user' as const, botId: null, source: 'user' as const, runId: null, createdAt: '2026-12-10T08:00:00.000Z', supersededBy: null };

  it('says how full the always-read memory is and marks which facts are always read', async () => {
    const memory = [
      { ...base, id: id(1), text: 'Lives in Riyadh', pinned: true, outside: false },
      { ...base, id: id(2), text: 'Visited Paris in 2019', pinned: false, outside: false },
    ];
    const mock = createMockBridge({ memory });
    const user = userEvent.setup();
    render(<Harness bridge={mock} />);
    await user.click(screen.getByRole('button', { name: 'opener' }));
    const dialog = await screen.findByRole('dialog', { name: 'What Majarra remembers' });
    await within(dialog).findByText('Lives in Riyadh');
    expect(within(dialog).getByText('Always read: 15 of 1,500 characters')).toBeInTheDocument();
    const [riyadh, paris] = facts(dialog);
    expect(within(must(riyadh)).getByRole('button', { name: 'Always read' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(must(paris)).getByRole('button', { name: 'Always read' })).toHaveAttribute('aria-pressed', 'false');

    await user.click(within(must(riyadh)).getByRole('button', { name: 'Always read' }));
    expect(await within(dialog).findByText('Always read: 0 of 1,500 characters')).toBeInTheDocument();
    expect(within(must(facts(dialog)[0])).getByRole('button', { name: 'Always read' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('says so when the always-read memory is full, and changes nothing', async () => {
    const memory = [
      { ...base, id: id(1), text: 'a'.repeat(500), pinned: true, outside: false },
      { ...base, id: id(2), text: 'b'.repeat(500), pinned: true, outside: false },
      { ...base, id: id(3), text: 'c'.repeat(500), pinned: true, outside: false },
      { ...base, id: id(4), text: 'Has two cats', pinned: false, outside: false },
    ];
    const user = userEvent.setup();
    render(<Harness bridge={createMockBridge({ memory })} />);
    await user.click(screen.getByRole('button', { name: 'opener' }));
    const dialog = await screen.findByRole('dialog', { name: 'What Majarra remembers' });
    const cats = (await within(dialog).findByText('Has two cats')).closest('li') as HTMLElement;
    await user.click(within(cats).getByRole('button', { name: 'Always read' }));
    expect(await within(dialog).findByText(/always-read memory is full/i)).toBeInTheDocument();
    expect(within(cats).getByRole('button', { name: 'Always read' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('marks a fact kept from a chat that read outside content', async () => {
    const memory = [{ ...base, id: id(1), text: 'Follows the Hilal club', source: 'extracted' as const, runId: 'run-1', pinned: true, outside: true }];
    const user = userEvent.setup();
    render(<Harness bridge={createMockBridge({ memory })} />);
    await user.click(screen.getByRole('button', { name: 'opener' }));
    const dialog = await screen.findByRole('dialog', { name: 'What Majarra remembers' });
    await within(dialog).findByText('Follows the Hilal club');
    expect(within(dialog).getByText('From a chat that read outside content')).toBeInTheDocument();
  });
});

describe('P12-M2 memory panel: import from another assistant', () => {
  it('shows what the file holds, leaves out orders, and keeps only the ticked facts', async () => {
    const { user, dialog, invoke } = await openPanel();
    await user.click(within(dialog).getByRole('button', { name: 'Import from another assistant' }));
    const found = await within(dialog).findByRole('region', { name: '3 facts found in your ChatGPT export' });
    expect(
      within(found).getByText('I left out 1 lines that read like instructions to an assistant. An import never adds rules.'),
    ).toBeInTheDocument();
    const boxes = within(found).getAllByRole('checkbox');
    expect(boxes).toHaveLength(3);
    for (const box of boxes) expect(box).toBeChecked();
    expect(within(found).queryByText('Always answer in English')).toBeNull();
    await user.click(within(found).getByRole('checkbox', { name: 'Works on marketing at a nonprofit' }));
    await user.click(within(found).getByRole('button', { name: 'Keep 2' }));
    expect(await within(dialog).findByText('Added 2 facts from the import.')).toBeInTheDocument();
    const texts = facts(dialog).map((li) => li.querySelector('.fact-text')?.textContent);
    expect(texts).toContain('Lives in Riyadh');
    expect(texts).toContain('Prefers short summaries');
    expect(texts).not.toContain('Works on marketing at a nonprofit');
    const apply = invoke.mock.calls.find(([channel]) => channel === 'memory.importApply');
    expect(apply?.[1]).toMatchObject({ scope: 'user', picks: [0, 2] });
    // The renderer never sends a path or the fact text: only which ones.
    expect(JSON.stringify(apply?.[1])).not.toContain('Riyadh');
  });

  it('Cancel keeps nothing', async () => {
    const { user, dialog, invoke } = await openPanel();
    await user.click(within(dialog).getByRole('button', { name: 'Import from another assistant' }));
    await within(dialog).findByRole('region', { name: /facts found/ });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(within(dialog).queryByRole('region', { name: /facts found/ })).toBeNull();
    expect(invoke.mock.calls.some(([channel]) => channel === 'memory.importApply')).toBe(false);
  });

  it('a file of orders only keeps nothing and says why', async () => {
    const orders = await openPanel({ memoryExport: { origin: 'file', lines: ['Always answer in English'] } });
    await orders.user.click(within(orders.dialog).getByRole('button', { name: 'Import from another assistant' }));
    expect(
      await within(orders.dialog).findByText(
        'Everything in that file reads like instructions to an assistant, so I kept nothing. An import never adds rules.',
      ),
    ).toBeInTheDocument();
  });

  it('a closed dialog changes nothing', async () => {
    const { user, dialog } = await openPanel({ memoryExport: null });
    await user.click(within(dialog).getByRole('button', { name: 'Import from another assistant' }));
    await waitFor(() => expect(within(dialog).queryByRole('region', { name: /facts found/ })).toBeNull());
    expect(within(dialog).getByRole('button', { name: 'Import from another assistant' })).toBeInTheDocument();
  });
});

describe('memory panel: Remembered and Skills', () => {
  it('shows one at a time: Skills leaves the list and the add box out, and arrows switch back', async () => {
    const { dialog, user } = await openPanel();
    const views = within(dialog).getByRole('tablist', { name: 'Show' });
    const remembered = within(views).getByRole('tab', { name: 'Remembered' });
    const skills = within(views).getByRole('tab', { name: 'Skills' });
    expect(remembered).toHaveAttribute('aria-selected', 'true');
    expect(within(dialog).queryByRole('heading', { name: 'Skills' })).toBeNull();
    await user.click(skills);
    expect(skills).toHaveAttribute('aria-selected', 'true');
    expect(await within(dialog).findByRole('heading', { name: 'Skills' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('list', { name: 'Remembered' })).toBeNull();
    expect(within(dialog).queryByRole('textbox')).toBeNull();
    expect(within(dialog).queryByRole('checkbox')).toBeNull();
    await user.keyboard('{ArrowLeft}');
    expect(remembered).toHaveFocus();
    expect(remembered).toHaveAttribute('aria-selected', 'true');
    expect(await within(dialog).findByRole('list', { name: 'Remembered' })).toBeInTheDocument();
  });

  it('opens on Skills when a recorded draft waits there', async () => {
    setRecordedDraft({ phase: 'draft', botId: null, name: 'inbox', description: 'Check the inbox', body: '1. Open it', secret: 0, tried: false });
    try {
      const { dialog } = await openPanel();
      expect(within(dialog).getByRole('tab', { name: 'Skills' })).toHaveAttribute('aria-selected', 'true');
      expect(within(dialog).getByRole('heading', { name: 'Skills' })).toBeInTheDocument();
    } finally {
      setRecordedDraft(null);
    }
  });

  it('keeps a half-written skill when switching to Remembered and back', async () => {
    const { dialog, user } = await openPanel();
    await user.click(within(dialog).getByRole('tab', { name: 'Skills' }));
    await user.click(await within(dialog).findByRole('button', { name: 'New skill' }));
    const box = within(dialog).getByRole('textbox', { name: 'How do you do this task? Write it in your own words.' });
    await user.type(box, 'Check the inbox first');
    await user.click(within(dialog).getByRole('tab', { name: 'Remembered' }));
    expect(within(dialog).queryByRole('textbox', { name: /How do you do this task/ })).toBeNull();
    await user.click(within(dialog).getByRole('tab', { name: 'Skills' }));
    expect(within(dialog).getByRole('textbox', { name: /How do you do this task/ })).toHaveValue('Check the inbox first');
  });
});
