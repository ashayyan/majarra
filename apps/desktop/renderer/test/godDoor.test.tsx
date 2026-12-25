import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import { fillTemplate } from '../src/galaxy/model';
import { SAMPLE_GOD_REPORT } from '../src/mock/god';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS, type MockBridgeOptions } from '../src/mockBridge';
import en from '../src/i18n/en.json';
import { fakeWindow } from './helpers';

// God mode is easy to find, from the search and from "When to ask", and still asks for its phrase.

const OPEN = SAMPLE_THREADS[0] as { id: string; title: string };
const PHRASE = fillTemplate(en.godPhraseLabel, { phrase: en.godPhrase });

async function shell({ fail, ...more }: { fail?: BridgeChannel } & MockBridgeOptions = {}) {
  const mock = createMockBridge({ threads: SAMPLE_THREADS, attachPick: { files: [{ id: 'b0000000-0000-4000-8000-000000000001', name: 'costs.csv' }], refused: [] }, ...more });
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

  it('is in the menu over Home, for the chat with nothing in it yet, and When to ask says God mode while it is on', async () => {
    const { user } = await shell();
    await user.click(screen.getByRole('button', { name: en.galaxyMore }));
    await user.click(screen.getByRole('menuitem', { name: en.godOpen }));
    await form();
    await turnOn(user);
    expect(await screen.findByRole('button', { name: `${en.chatModeLabel}: ${en.logKindGod}` })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.godBarStop }));
    expect(await screen.findByRole('button', { name: `${en.chatModeLabel}: ${en.chatModeAskRisky}` })).toBeInTheDocument();
  });

  describe('is called after its goal', () => {
    const GOAL = 'Make the opening sheet for Oasis Bakery and put the prices in it for every day of the week';
    const names = () => [...document.querySelectorAll('.thread-pick')].map((el) => el.textContent ?? '');
    const called = async (words: string) => waitFor(() => expect(names().filter((n) => n.includes(words))).toHaveLength(1));

    it('when the goal is given in the form, so two of them can be told apart', async () => {
      const { user, sent } = await shell();
      await fromAsk(user);
      await user.type(screen.getByRole('textbox', { name: en.godGoal }), GOAL);
      await turnOn(user);
      await called('Make the opening sheet for Oasis Bakery');
      expect(sent('thread.rename')).toHaveLength(1);
      expect(names().some((n) => n.startsWith(en.logKindGod))).toBe(false);
      expect(screen.getByRole('heading', { level: 2, name: /^Make the opening sheet/ })).toBeInTheDocument();
    });

    it('when it is given in the chat after, once', async () => {
      const { user, sent } = await shell();
      await fromAsk(user);
      await turnOn(user);
      await called(en.logKindGod);
      await user.type(box(), 'Tidy the shop{Enter}');
      await called('Tidy the shop');
      expect(sent('thread.rename')).toEqual([{ threadId: expect.any(String) as string, words: 'Tidy the shop' }]);
    });

    it('also when the goal or the first message holds a key that goes as it is: the name leaves the key out', async () => {
      const key = ['gh', 'p_'].join('') + 'a1B2'.repeat(9);
      const { user } = await shell();
      await fromAsk(user);
      await user.type(screen.getByRole('textbox', { name: en.godGoal }), `Push with ${key} today`);
      await user.type(screen.getByRole('textbox', { name: PHRASE }), en.godPhrase);
      await user.click(screen.getByRole('button', { name: en.godOn }));
      await user.click(await screen.findByRole('button', { name: en.godSendAsIs }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await called('Push with [key] today');
      expect(names().some((n) => n.startsWith(en.logKindGod))).toBe(false);

      await user.click(screen.getByRole('button', { name: en.godBarStop }));
      await user.click(screen.getAllByRole('button', { name: en.chatNew })[0] as HTMLElement);
      await fromAsk(user);
      await turnOn(user);
      await called(en.logKindGod);
      await user.type(box(), `Ship with ${key}{Enter}`);
      await user.click(await screen.findByRole('button', { name: en.godSendAsIs }));
      await called('Ship with [key]');
      expect(names().join()).not.toContain(key.slice(0, 8));
    });

    it('but not a chat that has a name', async () => {
      const { user, sent } = await shell();
      await user.click(row());
      await fromAsk(user);
      await user.type(screen.getByRole('textbox', { name: en.godGoal }), 'Tidy the shop');
      await turnOn(user);
      expect(sent('job.start')).toHaveLength(1);
      expect(sent('thread.rename')).toEqual([]);
    });
  });

  it('says so when the new chat could not be made', async () => {
    const { user } = await shell({ fail: 'thread.create' });
    await user.click(askChip());
    await user.click(screen.getByRole('menuitem', { name: en.godOpen }));
    expect(await screen.findByText(en.godFailed)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

type Session = NonNullable<MockBridgeOptions['godSessions']>[number];
const BOT = SAMPLE_BOTS[0] as (typeof SAMPLE_BOTS)[number];
const session = (over: Partial<Session> = {}) => ({ ...SAMPLE_GOD_REPORT.session, endsAt: new Date(Date.now() + 3 * 3_600_000).toISOString(), ...over }) as Session;
const report = () => screen.getByRole('region', { name: en.godReportLive });
const reportTitle = () => screen.getByRole('heading', { name: en.godReportLive });

describe('where God mode is on already', () => {
  let screenOf: ReturnType<typeof fakeWindow> | null = null;
  afterEach(() => {
    screenOf?.restore();
    screenOf = null;
  });
  const isOn = () => screen.findByRole('button', { name: `${en.chatModeLabel}: ${en.logKindGod}` });

  it('the menu ticks God mode and no other level, and its row opens the report with what waits, not the form', async () => {
    const { user, sent } = await shell({ godSessions: [session()] });
    await user.click(row());
    await user.click(await isOn());
    expect(screen.getAllByRole('menuitemradio', { checked: true }).map((el) => el.textContent)).toEqual([en.godOpen]);
    expect(screen.getByRole('menuitemradio', { name: en.godOpen })).toHaveFocus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(reportTitle()).toHaveFocus());
    expect(report()).toHaveTextContent('Sign in to the hosting account');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sent('godMode.enable')).toEqual([]);
    // One Stop, in the bar over it.
    expect(screen.getAllByRole('button', { name: en.godBarStop })).toHaveLength(1);
  });

  it('the search opens the report too, also while it is paused', async () => {
    const { user } = await shell({ godSessions: [session({ status: 'paused' })] });
    await user.click(row());
    await isOn();
    await user.keyboard('{Control>}k{/Control}');
    await user.type(screen.getByRole('combobox'), 'god');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(reportTitle()).toHaveFocus());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a new chat with a bot it is on for shows that report, and makes no chat', async () => {
    const { user, sent } = await shell({ bots: SAMPLE_BOTS, godSessions: [session({ scope: { kind: 'bot', botId: BOT.id } })] });
    await user.keyboard('{Control>}k{/Control}');
    await user.type(screen.getByRole('combobox'), fillTemplate(en.botChatWith, { name: BOT.name }));
    await user.keyboard('{Enter}');
    await user.click(await isOn());
    await user.click(screen.getByRole('menuitemradio', { name: en.godOpen }));
    await waitFor(() => expect(reportTitle()).toHaveFocus());
    expect(sent('thread.create')).toEqual([]);
  });

  it('on a narrow window, where the report covers the bar, Stop is in the report and the focus stays there', async () => {
    screenOf = fakeWindow(1280);
    const { user, sent } = await shell({ godSessions: [session()] });
    await user.click(row());
    await isOn();
    screenOf.resize(360);
    await user.click(await isOn());
    await user.click(screen.getByRole('menuitemradio', { name: en.godOpen }));
    await waitFor(() => expect(reportTitle()).toHaveFocus());
    await user.click(within(report()).getByRole('button', { name: en.godBarStop }));
    await waitFor(() => expect(sent('godMode.stop')).toEqual([{}]));
    await waitFor(() => expect(screen.getByRole('heading', { name: en.godReportTitle })).toHaveFocus());
    expect(screen.queryByRole('button', { name: en.godBarStop })).toBeNull();
  });
});
