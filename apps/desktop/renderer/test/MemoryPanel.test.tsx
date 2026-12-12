import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { I18nProvider, type Locale } from '../src/i18n';
import { MemoryPanel } from '../src/memory/MemoryPanel';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_MEMORY, type MockBridgeOptions } from '../src/mockBridge';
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
    const tabs = within(dialog).getAllByRole('tab');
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

  it('Keep it and Escape both back out, focus back on Forget', async () => {
    const { dialog, user, invoke } = await openPanel();
    const forget = () => within(must(facts(dialog)[0])).getByRole('button', { name: 'Forget' });
    await user.click(forget());
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(forget()).toHaveFocus();
    await user.keyboard('{Enter}');
    await user.keyboard('{Enter}'); // Enter on "Keep it", which has focus.
    expect(forget()).toHaveFocus();
    expect(invoke).not.toHaveBeenCalledWith('memory.forget', expect.anything());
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

describe('P8-B7 memory panel: import from Claude Code', () => {
  it('shows facts and skills with what was left out, and keeps only what is ticked', async () => {
    const { user, dialog, invoke } = await openPanel();
    await user.click(within(dialog).getByRole('button', { name: 'Import from Claude Code' }));
    const found = await within(dialog).findByRole('region', { name: 'From my-app: 2 facts and 2 skills' });
    expect(within(found).getByText('I left out 4 lines that read like instructions to an assistant. An import never adds rules.')).toBeInTheDocument();
    expect(within(found).getByText('@ links to other files, not followed: 1.')).toBeInTheDocument();
    // Every fact and every keepable skill starts ticked; one with a key cannot be ticked.
    const deploy = within(found).getByRole('checkbox', { name: /deploy-preview/ });
    const keyed = within(found).getByRole('checkbox', { name: /call-api/ });
    expect(deploy).toBeChecked();
    expect(keyed).not.toBeChecked();
    expect(keyed).toBeDisabled();
    expect(within(found).getByText("A skill can't hold a key, token, card or bank number. Keep those in the vault.")).toBeInTheDocument();
    expect(within(found).getByText('allowed-tools, hooks')).toBeInTheDocument();
    expect(within(found).getByText('Skills you keep are shared with every bot.')).toBeInTheDocument();
    await user.click(within(found).getByRole('checkbox', { name: 'The team ships on Thursdays.' }));
    await user.click(within(found).getByRole('button', { name: 'Keep 2' }));
    expect(await within(dialog).findByText('Added 1 facts and 1 skills from Claude Code.')).toBeInTheDocument();
    const apply = invoke.mock.calls.find(([channel]) => channel === 'memory.claudeCodeApply');
    expect(apply?.[1]).toMatchObject({ scope: 'user', facts: [0], skills: [0] });
    // Only places, never the text.
    expect(JSON.stringify(apply?.[1])).not.toContain('monorepo');
    const texts = facts(dialog).map((li) => li.querySelector('.fact-text')?.textContent);
    expect(texts).toContain('This project is a pnpm monorepo with an Electron app.');
    expect(texts).not.toContain('The team ships on Thursdays.');
    expect(await within(dialog).findByText('deploy-preview')).toBeInTheDocument();
  });

  it('Cancel keeps nothing', async () => {
    const { user, dialog, invoke } = await openPanel();
    await user.click(within(dialog).getByRole('button', { name: 'Import from Claude Code' }));
    await within(dialog).findByRole('region', { name: /From my-app/ });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(within(dialog).queryByRole('region', { name: /From my-app/ })).toBeNull();
    expect(invoke.mock.calls.some(([channel]) => channel === 'memory.claudeCodeApply')).toBe(false);
  });

  it('an empty folder says what to pick', async () => {
    const none = await openPanel({
      claudeCodeFolder: { folder: 'x', files: [], facts: [], instructions: 0, tooLong: 0, more: 0, links: 0, skills: [], skipped: 0, moreSkills: 0 },
    });
    await none.user.click(within(none.dialog).getByRole('button', { name: 'Import from Claude Code' }));
    expect(
      await within(none.dialog).findByText('I found no CLAUDE.md or skills in that folder. Pick a project folder, your .claude folder or a skills folder.'),
    ).toBeInTheDocument();
  });
});
