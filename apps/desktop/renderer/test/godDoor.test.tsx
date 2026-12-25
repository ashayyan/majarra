import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import { fillTemplate } from '../src/galaxy/model';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import en from '../src/i18n/en.json';

// God mode is easy to find, from the search and from "When to ask", and still asks for its phrase.

const OPEN = SAMPLE_THREADS[0] as { id: string; title: string };
const PHRASE = fillTemplate(en.godPhraseLabel, { phrase: en.godPhrase });

async function shell({ fail }: { fail?: BridgeChannel } = {}) {
  const mock = createMockBridge({ threads: SAMPLE_THREADS, attachPick: { files: [{ id: 'b0000000-0000-4000-8000-000000000001', name: 'costs.csv' }], refused: [] } });
  const invoke = vi.fn((channel: BridgeChannel, payload: never) => (channel === fail ? Promise.reject(new Error('no')) : mock.invoke(channel, payload)));
  render(<App bridge={{ ...mock, invoke: invoke as MajarraBridge['invoke'] }} />);
  await waitFor(row);
  const user = userEvent.setup();
  return { user, sent: (channel: BridgeChannel) => invoke.mock.calls.filter(([c]) => c === channel).map(([, payload]) => payload as Record<string, unknown>) };
}
type User = ReturnType<typeof userEvent.setup>;

const row = () => {
  const at = document.querySelector<HTMLElement>(`.thread-pick[data-thread="${OPEN.id}"]`);
  if (!at) throw new Error('the chat is not in the list yet');
  return at;
};
const form = () => screen.findByRole('dialog', { name: en.godTitle });
const box = () => screen.getByRole('textbox', { name: en.chatPromptLabel });
async function fromSearch(user: User) {
  await user.keyboard('{Control>}k{/Control}');
  await user.type(screen.getByRole('combobox'), 'god');
  await user.keyboard('{Enter}');
  return form();
}
const askChip = () => screen.getByRole('button', { name: new RegExp(`^${en.chatModeLabel}: `) });
async function fromAsk(user: User) {
  await user.click(askChip());
  await user.click(screen.getByRole('menuitem', { name: en.godOpen }));
  return form();
}
async function turnOn(user: User) {
  await screen.findByRole('radio', { name: en.machineThisPc, checked: true });
  await user.type(screen.getByRole('textbox', { name: PHRASE }), en.godPhrase);
  await user.click(screen.getByRole('button', { name: en.godOn }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: en.godTitle })).toBeNull());
}

describe('the way to God mode', () => {
  it('is found by its name in the search, and opens the form for the open chat with nothing turned on', async () => {
    const { user, sent } = await shell();
    await user.click(row());
    await fromSearch(user);
    expect(screen.getByRole('button', { name: en.godOn })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: en.godKeepOff }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(row()).toHaveFocus();
    expect(sent('godMode.enable')).toEqual([]);
    expect(sent('thread.create')).toEqual([]);
    expect(sent('thread.delete')).toEqual([]);
  });

  it('is the last row under When to ask, and gives the focus back to it', async () => {
    const { user } = await shell();
    await user.click(row());
    await user.click(await screen.findByRole('button', { name: new RegExp(`^${en.chatModeLabel}: `) }));
    expect(screen.getByRole('menu', { name: en.chatModeLabel }).lastElementChild).toHaveTextContent(en.godOpen);
    await user.keyboard('{Escape}');
    await fromAsk(user);
    await user.keyboard('{Escape}');
    expect(askChip()).toHaveFocus();
  });

  it('in a new chat, Keep it off leaves no chat behind, and the words stay in the box', async () => {
    const { user, sent } = await shell();
    await user.type(box(), 'Tidy the shop');
    await fromAsk(user);
    await user.click(screen.getByRole('button', { name: en.godKeepOff }));
    expect(box()).toHaveValue('Tidy the shop');
    await waitFor(() => expect(sent('thread.delete')).toHaveLength(1));
    expect(sent('godMode.enable')).toEqual([]);
  });

  it('in a new chat, turning it on opens that chat with the picked level and the words still in the box', async () => {
    const { user, sent } = await shell();
    await user.type(box(), 'Tidy the shop');
    await user.click(askChip());
    await user.click(screen.getByRole('menuitemradio', { name: en.chatModeAskAlways }));
    await fromAsk(user);
    await turnOn(user);
    expect(sent('thread.create')).toEqual([{ title: 'God mode', mode: 'ask_always' }]);
    expect(sent('godMode.enable')).toHaveLength(1);
    expect(sent('thread.delete')).toEqual([]);
    expect(box()).toHaveValue('Tidy the shop');
  });

  it('in a new chat keeps the model, the level and the file picked before it, also from the search', async () => {
    const { user, sent } = await shell();
    await user.click(askChip());
    await user.click(screen.getByRole('menuitemradio', { name: en.chatModeAskAlways }));
    await user.type(box(), '/model opus{Enter}');
    await user.click(screen.getByRole('button', { name: en.chatPlusMenu }));
    await user.click(screen.getByRole('menuitem', { name: en.chatAttachFiles }));
    expect(await screen.findByText('costs.csv')).toBeInTheDocument();
    await fromSearch(user);
    await turnOn(user);
    expect(sent('thread.create')).toEqual([{ title: 'God mode', mode: 'ask_always', model: 'opus' }]);
    expect(screen.getByText('costs.csv')).toBeInTheDocument();
  });

  it('is in the menu of a chat with nothing in it yet, and When to ask says God mode while it is on', async () => {
    const { user } = await shell();
    await user.click(screen.getByRole('button', { name: en.chatMore }));
    expect(screen.getAllByRole('menuitem').map((el) => el.textContent)).toEqual([en.godOpen]);
    await user.click(screen.getByRole('menuitem', { name: en.godOpen }));
    await form();
    await turnOn(user);
    expect(await screen.findByRole('button', { name: `${en.chatModeLabel}: ${en.logKindGod}` })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.godBarStop }));
    expect(await screen.findByRole('button', { name: `${en.chatModeLabel}: ${en.chatModeAskRisky}` })).toBeInTheDocument();
  });

  it('says so when the new chat could not be made', async () => {
    const { user } = await shell({ fail: 'thread.create' });
    await user.click(askChip());
    await user.click(screen.getByRole('menuitem', { name: en.godOpen }));
    expect(await screen.findByText(en.godFailed)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
