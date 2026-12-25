import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MajarraBridge, ThreadSummary } from '../src/bridge';
import { ChatView } from '../src/chat/ChatView';
import { usePlanDrafts } from '../src/chat/usePlanDrafts';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS } from '../src/mockBridge';
import { readEngineFacts, type EngineFacts } from '../src/teams/engineFacts';
import { BOT_ENGINE_CHOICES } from '../src/bridge';
import { engineName } from '../src/bots/engineNames';
import { SAMPLE_PLAN } from '../src/mock/chat';
import en from '../src/i18n/en.json';

vi.mock('../src/chat/ready', () => ({ CHAT_READY: true }));
vi.mock('../src/teams/engineFacts', async (load) => ({ ...(await load<object>()), readEngineFacts: vi.fn() }));

const THREAD = SAMPLE_THREADS[0] as ThreadSummary;
const PLAIN = SAMPLE_THREADS[1] as ThreadSummary;
const BOTS = { ...(SAMPLE_THREADS[2] as ThreadSummary), botId: SAMPLE_BOTS[0]?.id ?? '' };

function setup(answers: Record<string, (payload: unknown) => unknown> = {}) {
  const mock = createMockBridge({ threads: [...SAMPLE_THREADS.slice(0, 2), BOTS], reply: 'manual' });
  const calls: { channel: string; payload: unknown }[] = [];
  const invoke = ((channel: string, payload: unknown) => {
    calls.push({ channel, payload });
    const own = answers[channel]?.(payload);
    return own === undefined ? mock.invoke(channel as never, payload as never) : Promise.resolve(own);
  }) as MajarraBridge['invoke'];
  const bridge: MajarraBridge = { ...mock, invoke };
  return { bridge, mock, calls, asked: (channel: string) => calls.filter((c) => c.channel === channel).map((c) => c.payload) };
}
const refuse = (code: string) => ({ ok: false, error: { code, message: code } });

async function open(threadId: string | null, answers?: Parameters<typeof setup>[0]) {
  const at = setup(answers);
  render(<ChatView bridge={at.bridge} threadId={threadId} />);
  const user = userEvent.setup();
  const box = await screen.findByRole('textbox', { name: en.chatPromptLabel });
  return { ...at, user, box };
}
const card = () => screen.findByRole('region', { name: en.chatPlanTitle });
const press = (name: string) => screen.getByRole('button', { name });

beforeEach(() => {
  localStorage.clear();
  vi.mocked(readEngineFacts).mockResolvedValue(Object.fromEntries(BOT_ENGINE_CHOICES.map((e) => [e, { state: 'ready', allowed: true, alone: true }])) as unknown as EngineFacts);
});
afterEach(() => vi.useRealTimers());

describe('plan mode', () => {
  it('is one press in the composer, and says so while it is on', async () => {
    const { user, asked } = await open(PLAIN.id);
    const chip = press(en.chatPlanMode);
    expect(chip).toHaveAttribute('aria-pressed', 'false');
    await user.click(chip);
    await waitFor(() => expect(chip).toHaveAttribute('aria-pressed', 'true'));
    expect(asked('plan.setMode')).toEqual([{ threadId: PLAIN.id, on: true }]);
  });

  it('says that an engine cannot be held to it, and names one that can', async () => {
    const { user } = await open(PLAIN.id, { 'plan.setMode': () => ({ ok: true, data: { on: false, refused: 'ENGINE' } }) });
    await user.click(press(en.chatPlanMode));
    expect(await screen.findByText(en.chatPlanEngine)).toBeInTheDocument();
    expect(en.chatPlanEngine).toContain('Claude Code');
    expect(press(en.chatPlanMode)).toHaveAttribute('aria-pressed', 'false');
  });

  it('leads from the refusal to the models, and is on once one that can plan is picked', async () => {
    let engine: unknown = 'cursor';
    const { user, asked } = await open(PLAIN.id, {
      'thread.setModel': (p) => void ({ engine } = p as { engine: unknown }),
      'plan.setMode': () => (engine === 'codex' ? undefined : { ok: true, data: { on: false, refused: 'ENGINE' } }),
    });
    await user.click(press(en.chatPlanMode));
    await user.click(await screen.findByRole('button', { name: en.chatPlanPick }));
    await user.click(await screen.findByRole('menuitemradio', { name: engineName('codex') }));
    await waitFor(() => expect(press(en.chatPlanMode)).toHaveAttribute('aria-pressed', 'true'));
    expect(asked('plan.setMode')).toHaveLength(2);
    expect(screen.queryByText(en.chatPlanEngine)).not.toBeInTheDocument();
  });

  it("says whose engine it is, a bot's or the chat's, until a message goes without a plan", async () => {
    const refused = { 'plan.setMode': () => ({ ok: true, data: { on: false, refused: 'ENGINE' } }) };
    const { user, box, asked } = await open(BOTS.id, refused);
    await user.click(press(en.chatPlanMode));
    expect(await screen.findByText(en.chatPlanEngineBot)).toBeInTheDocument();
    expect(screen.queryByText(en.chatPlanEngine)).not.toBeInTheDocument();
    await user.type(box, 'Go on then{Enter}');
    await waitFor(() => expect(asked('thread.send')).toHaveLength(1));
    expect(screen.queryByText(en.chatPlanEngineBot)).not.toBeInTheDocument();
  });

  it('is set on a new chat before its first message goes', async () => {
    const { user, box, calls } = await open(null);
    await user.click(press(en.chatPlanMode));
    await user.type(box, 'Build a site{Enter}');
    await waitFor(() => expect(calls.map((c) => c.channel)).toContain('thread.send'));
    const order = calls.map((c) => c.channel);
    expect(order.indexOf('plan.setMode')).toBeGreaterThan(order.indexOf('thread.create'));
    expect(order.indexOf('plan.setMode')).toBeLessThan(order.indexOf('thread.send'));
  });

  it('sends nothing when the new chat cannot be held to a plan, and gives the words back', async () => {
    const { user, box, asked } = await open(null, { 'plan.setMode': () => ({ ok: true, data: { on: false, refused: 'ENGINE' } }) });
    await user.click(press(en.chatPlanMode));
    await user.type(box, 'Build a site{Enter}');
    expect(await screen.findByText(en.chatPlanEngine)).toBeInTheDocument();
    expect(box).toHaveValue('Build a site');
    expect(asked('thread.send')).toEqual([]);
  });

  it('leaves no empty chat behind when a plan is refused, and an engine that can plan sends it after all', async () => {
    let engine: unknown;
    const { user, box, calls, mock } = await open(null, {
      'thread.setModel': (p) => void ({ engine } = p as { engine: unknown }),
      'plan.setMode': () => (engine === 'codex' ? undefined : { ok: true, data: { on: false, refused: 'ENGINE' } }),
    });
    const list = async () => ((await mock.invoke('thread.list', {} as never)) as { data: ThreadSummary[] }).data.map((c) => c.title);
    const before = await list();
    await user.click(press(en.chatPlanMode));
    await user.type(box, 'Build a site{Enter}');
    await screen.findByText(en.chatPlanEngine);
    await waitFor(async () => expect(await list()).toEqual(before));
    expect(press(en.chatPlanMode)).toHaveAttribute('aria-pressed', 'false');
    await user.click(await screen.findByRole('button', { name: en.chatPlanPick }));
    await user.click(await screen.findByRole('menuitemradio', { name: engineName('codex') }));
    await waitFor(() => expect(press(en.chatPlanMode)).toHaveAttribute('aria-pressed', 'true'));
    await user.click(box);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(calls.map((c) => c.channel)).toContain('thread.send'));
    expect(await list()).toHaveLength(before.length + 1);
  });

  it('leaves no empty chat behind when its goal does not start', async () => {
    const { user, box, mock } = await open(null, { 'job.start': () => refuse('BUSY') });
    const list = async () => ((await mock.invoke('thread.list', {} as never)) as { data: ThreadSummary[] }).data.length;
    const before = await list();
    await user.click(press(en.agentsGoalMode));
    await user.type(box, 'Build a site{Enter}');
    expect(await screen.findByText(en.agentsGoalFailed)).toBeInTheDocument();
    expect(box).toHaveValue('Build a site');
    await waitFor(async () => expect(await list()).toBe(before));
  });
});

describe('the plan', () => {
  it('waits for the person: a line over the message box, and the plan itself', async () => {
    await open(THREAD.id);
    expect(within(await card()).getByText('Read the old site')).toBeInTheDocument();
    expect(within(await card()).getByText(en.chatPlanYours)).toBeInTheDocument();
  });

  it('goes out as it reads now when it is approved, and Enter in its words never does that', async () => {
    const { user, asked } = await open(THREAD.id);
    await user.click(within(await card()).getByRole('button', { name: en.chatPlanEdit }));
    const words = screen.getByRole('textbox', { name: en.chatPlanText });
    expect(words).toHaveFocus();
    await user.type(words, '{Enter}4. Tell me{Enter}{Control>}{Enter}{/Control}');
    expect(asked('plan.approve')).toEqual([]);
    await user.click(press(en.chatPlanApprove));
    await waitFor(() => expect(asked('plan.approve')).toHaveLength(1));
    expect(asked('plan.approve')[0]).toMatchObject({ threadId: THREAD.id, planId: SAMPLE_PLAN.id, text: expect.stringContaining('4. Tell me') as string });
    expect(await screen.findByText(en.chatPlanApproved)).toBeInTheDocument();
    // The buttons are gone: the plan's own heading has the focus.
    expect(screen.getByRole('heading', { name: en.chatPlanTitle })).toHaveFocus();
  });

  it('keeps an edit when a newer draft arrives, and the person picks which one stays', async () => {
    const { user, mock, asked } = await open(THREAD.id);
    await user.click(within(await card()).getByRole('button', { name: en.chatPlanEdit }));
    const words = screen.getByRole('textbox', { name: en.chatPlanText });
    await user.clear(words);
    await user.type(words, 'My own plan');
    await act(() => mock.invoke('thread.send', { threadId: THREAD.id, text: 'Shorter' }));
    expect(await screen.findByText(en.chatPlanNewer)).toBeInTheDocument();
    expect(words).toHaveValue('My own plan');
    expect(screen.queryByRole('button', { name: en.chatPlanApprove })).not.toBeInTheDocument();
    await user.click(press(en.chatPlanMine));
    await user.click(press(en.chatPlanApprove));
    await waitFor(() => expect(asked('plan.approve')).toHaveLength(1));
    expect(asked('plan.approve')[0]).toMatchObject({ text: 'My own plan' });
    expect(asked('plan.approve')[0]).not.toMatchObject({ planId: SAMPLE_PLAN.id });
  });

  it('keeps an edit that was not saved when the chat is left and opened again', async () => {
    const { bridge } = setup();
    const user = userEvent.setup();
    const first = render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    await user.click(within(await card()).getByRole('button', { name: en.chatPlanEdit }));
    await user.type(screen.getByRole('textbox', { name: en.chatPlanText }), ' and more');
    first.unmount();
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    expect(((await screen.findByRole('textbox', { name: en.chatPlanText })) as HTMLTextAreaElement).value).toContain('and more');
    await user.click(press(en.chatPlanCancel));
  });

  it('holds back a password, and sends it only after "Send it as it is"', async () => {
    let first = true;
    const { user, asked } = await open(THREAD.id, {
      'plan.approve': () => {
        if (!first) return undefined;
        first = false;
        return refuse('SECRET_IN_TEXT');
      },
    });
    await card();
    await user.click(press(en.chatPlanApprove));
    await user.click(await screen.findByRole('button', { name: en.godSendAsIs }));
    await waitFor(() => expect(asked('plan.approve')).toHaveLength(2));
    expect(asked('plan.approve')[0]).not.toHaveProperty('secretOk');
    expect(asked('plan.approve')[1]).toMatchObject({ secretOk: true });
  });

  it('still waits when main could not send it', async () => {
    const { user } = await open(THREAD.id, { 'plan.approve': () => refuse('BUSY') });
    await card();
    await user.click(press(en.chatPlanApprove));
    expect(await screen.findByText(en.chatPlanBusy)).toBeInTheDocument();
    expect(press(en.chatPlanApprove)).toBeEnabled();
  });

  it('is dropped only after a second press', async () => {
    const { user, box, asked } = await open(THREAD.id);
    await card();
    await user.click(press(en.chatPlanDrop));
    expect(asked('plan.dismiss')).toEqual([]);
    expect(press(en.chatPlanKeep)).toHaveFocus();
    await user.click(press(en.chatPlanDrop));
    await waitFor(() => expect(screen.queryByRole('region', { name: en.chatPlanTitle })).not.toBeInTheDocument());
    expect(press(en.chatPlanMode)).toHaveAttribute('aria-pressed', 'false');
    await waitFor(() => expect(box).toHaveFocus());
  });

  it('is what the chat waits for: its state in the title bar says so, as the sidebar does', async () => {
    const { user } = await open(THREAD.id);
    await card();
    const standing = () => document.querySelector('.chat-head-state');
    expect(standing()).toHaveTextContent(en.botStateWaiting);
    await user.click(press(en.chatPlanDrop));
    await user.click(press(en.chatPlanDrop));
    await waitFor(() => expect(standing()).not.toHaveTextContent(en.botStateWaiting));
  });

  it('says what words for a change do only until the person does something else', async () => {
    const { user, box } = await open(THREAD.id);
    await card();
    const note = () => screen.queryByText(en.chatPlanAskNote);
    const ask = async () => {
      await user.click(press(en.chatPlanAsk));
      expect(note()).toBeInTheDocument();
    };
    await ask();
    await waitFor(() => expect(box).toHaveFocus());
    await user.keyboard('{Escape}');
    expect(note()).not.toBeInTheDocument();
    await ask();
    await user.click(within(await card()).getByRole('button', { name: en.chatPlanEdit }));
    expect(note()).not.toBeInTheDocument();
    await user.click(press(en.chatPlanCancel));
    await ask();
    await user.click(press(en.chatPlanApprove));
    await screen.findByText(en.chatPlanApproved);
    expect(note()).not.toBeInTheDocument();
  });

  it('takes the person to the message box to ask for changes, still in plan mode', async () => {
    const { user, box } = await open(THREAD.id);
    await card();
    await user.click(press(en.chatPlanAsk));
    await waitFor(() => expect(box).toHaveFocus());
    expect(screen.getByText(en.chatPlanAskNote)).toBeInTheDocument();
    expect(press(en.chatPlanMode)).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('plans under Needs you', () => {
  function List({ bridge, threads }: { bridge: MajarraBridge; threads: readonly ThreadSummary[] }) {
    return <ul>{usePlanDrafts(bridge, threads).map((n) => <li key={n.threadId}>{`${n.threadId} ${n.kind} ${n.line}`}</li>)}</ul>;
  }
  it('has a row for a chat whose draft waits, until it is decided', async () => {
    const { bridge, mock } = setup();
    render(<List bridge={bridge} threads={SAMPLE_THREADS} />);
    expect(await screen.findByText(`${THREAD.id} plan ${en.chatPlanWaits}`)).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    await act(() => mock.invoke('plan.dismiss', { threadId: THREAD.id, planId: SAMPLE_PLAN.id } as never));
    await waitFor(() => expect(screen.queryByRole('listitem')).not.toBeInTheDocument());
  });
});
