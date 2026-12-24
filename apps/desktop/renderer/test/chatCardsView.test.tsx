/**
 * P8-F2 in the chat: the todo card (a run's checklist, updated in place), the clarify card (a
 * question with choices, answered only by the person's press) and the `/model` slash command.
 */
import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatView } from '../src/chat/ChatView';
import type { ThreadSummary } from '../src/bridge';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS, type MockBridge, type MockStoredTool } from '../src/mockBridge';
import en from '../src/i18n/en.json';

const THREAD = SAMPLE_THREADS[0] as ThreadSummary;

async function typeAndSend(text: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole('textbox', { name: en.chatPromptLabel }));
  await user.keyboard(`${text}{Enter}`);
  return user;
}

const emit = (bridge: MockBridge, runId: string, event: Record<string, unknown>) =>
  act(() => bridge.emit({ threadId: THREAD.id, event: { runId, ...event } }));

const todoCall = (id: string, statuses: readonly string[]) => ({
  type: 'tool_call',
  toolCallId: id,
  name: 'TodoWrite',
  input: { todos: statuses.map((status, i) => ({ content: `Step ${String(i + 1)}`, status, activeForm: 'x' })) },
});

describe('todo card', () => {
  it('shows the run’s latest checklist as one card that updates in place, not as tool rows', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    await screen.findByRole('textbox', { name: en.chatPromptLabel });
    await typeAndSend('plan it');
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    emit(bridge, 'r1', { seq: 0, ...todoCall('t1', ['in_progress', 'pending', 'pending']) });
    const card = await screen.findByRole('region', { name: en.todoCardTitle });
    expect(within(card).getByText(en.todoCardProgress.replace('{done}', '0').replace('{total}', '3'))).toBeInTheDocument();
    expect(within(card).getByText(en.todoInProgress)).toBeInTheDocument();

    emit(bridge, 'r1', { seq: 1, ...todoCall('t2', ['completed', 'completed', 'in_progress']) });
    await waitFor(() => expect(within(card).getByText(en.todoCardProgress.replace('{done}', '2').replace('{total}', '3'))).toBeInTheDocument());
    expect(screen.getAllByRole('region', { name: en.todoCardTitle })).toHaveLength(1);
    expect(card.querySelectorAll('li[data-status="done"]')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /Updat(?:ed|ing) its plan/ })).toBeNull();
    expect(screen.queryByText('TodoWrite')).toBeNull();

    emit(bridge, 'r1', { seq: 2, type: 'tool_call', toolCallId: 'b1', name: 'Bash', input: { command: 'ls' } });
    emit(bridge, 'r1', { seq: 3, type: 'result', status: 'completed' });
    // Other steps keep their rows; the card stays after the run ends.
    await waitFor(() => expect(screen.getByText(en.chatReplyDone)).toBeInTheDocument());
    expect(screen.getByRole('region', { name: en.todoCardTitle })).toBeInTheDocument();
    expect(screen.getByText('Ran a command')).toBeInTheDocument();
  });
});

describe('todo card', () => {
  it('reads a stored reply’s checklist with tool.get and shows engine text as text, isolated', async () => {
    const tools: MockStoredTool[] = [
      { name: 'TodoWrite', input: { todos: [{ content: 'old', status: 'pending' }] }, status: 'done' },
      { name: 'TodoWrite', input: { todos: [{ content: '<img src=x onerror=alert(1)>', status: 'completed' }, { content: 'Write the summary', status: 'pending' }] }, status: 'done' },
    ];
    const bridge = createMockBridge({
      threads: SAMPLE_THREADS,
      messages: { [THREAD.id]: [{ role: 'user', text: 'go' }, { role: 'assistant', text: 'done', tools }] },
    });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    const card = await screen.findByRole('region', { name: en.todoCardTitle });
    const text = await within(card).findByText('<img src=x onerror=alert(1)>');
    expect(text.tagName).toBe('BDI');
    expect(text).toHaveAttribute('dir', 'auto');
    expect(card.querySelector('img')).toBeNull();
    expect(within(card).queryByText('old')).toBeNull();
    // Only the latest list is fetched.
    expect(bridge.toolGets).toHaveLength(1);
  });

  it('a stored list that cannot be read stays a plain tool row', async () => {
    const tools: MockStoredTool[] = [{ name: 'TodoWrite', input: 'not json at all', status: 'done' }];
    const bridge = createMockBridge({
      threads: SAMPLE_THREADS,
      messages: { [THREAD.id]: [{ role: 'user', text: 'go' }, { role: 'assistant', text: 'done', tools }] },
    });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    expect(await screen.findByRole('button', { name: /Updated its plan/ })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: en.todoCardTitle })).toBeNull();
  });

  it('plays the mock’s todo script end to end', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'todo', stepMs: 1 });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    await screen.findByRole('textbox', { name: en.chatPromptLabel });
    await typeAndSend('plan the work');
    // The stored reply's card takes the live one's place when the run ends, so look it up each time.
    const card = () => screen.getByRole('region', { name: en.todoCardTitle });
    await waitFor(() => expect(within(card()).getByText(en.todoCardProgress.replace('{done}', '1').replace('{total}', '3'))).toBeInTheDocument());
  });
});

describe('clarify card', () => {
  it('shows the question with its choices, never answers, and sends the person’s pick as their next message', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'clarify', stepMs: 1 });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    await screen.findByRole('textbox', { name: en.chatPromptLabel });
    const user = await typeAndSend('write a report');
    const card = await screen.findByRole('form', { name: en.clarifyTitle });
    expect(within(card).getByRole('group', { name: /Which format do you want for the report?/ })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText(en.clarifyHint)).toBeInTheDocument());
    // The run is over: the card now sits under the stored reply.
    const open = screen.getByRole('form', { name: en.clarifyTitle });
    // Nothing goes out on its own.
    await new Promise((r) => setTimeout(r, 30));
    expect(bridge.sent.map((s) => s.text)).toEqual(['write a report']);

    const send = within(open).getByRole('button', { name: en.clarifySend });
    expect(send).toHaveAttribute('aria-disabled', 'true');
    const short = within(open).getByRole('button', { name: /Short summary/ });
    await user.click(short);
    expect(short).toHaveAttribute('aria-pressed', 'true');
    await user.click(send);
    await waitFor(() => expect(bridge.sent.map((s) => s.text)).toEqual(['write a report', 'Short summary']));
    // Answered: the choices are closed.
    await waitFor(() => expect(within(screen.getAllByRole('form', { name: en.clarifyTitle })[0] as HTMLElement).getByText(en.clarifyAnswered)).toBeInTheDocument());
  });
});

describe('clarify card', () => {
  const ask = {
    type: 'tool_call',
    toolCallId: 'ask1',
    name: 'AskUserQuestion',
    input: { questions: [{ question: 'Which colour?', options: [{ label: 'Blue' }, { label: 'Gold' }] }] },
  };

  it('waits while the run is still going, then takes the person’s own words', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    await screen.findByRole('textbox', { name: en.chatPromptLabel });
    const user = await typeAndSend('go');
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    emit(bridge, 'r1', { seq: 0, ...ask });
    const card = await screen.findByRole('form', { name: en.clarifyTitle });
    expect(within(card).getByRole('button', { name: 'Blue' })).toBeDisabled();
    expect(within(card).getByText(en.clarifyWaiting)).toBeInTheDocument();
    emit(bridge, 'r1', { seq: 1, type: 'result', status: 'completed' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Blue' })).toBeEnabled());
    const open = screen.getByRole('form', { name: en.clarifyTitle });
    await user.type(within(open).getByRole('textbox', { name: en.clarifyOwnLabel }), 'Green, please');
    await user.click(within(open).getByRole('button', { name: en.clarifySend }));
    await waitFor(() => expect(bridge.sent.map((s) => s.text)).toEqual(['go', 'Green, please']));
  });

  it('an old question in history is shown as answered once the person wrote after it', async () => {
    const tools: MockStoredTool[] = [{ name: 'AskUserQuestion', input: ask.input, status: 'error' }];
    const bridge = createMockBridge({
      threads: SAMPLE_THREADS,
      messages: { [THREAD.id]: [{ role: 'user', text: 'go' }, { role: 'assistant', text: '', tools }, { role: 'user', text: 'Gold' }] },
    });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    const card = await screen.findByRole('form', { name: en.clarifyTitle });
    expect(within(card).getByText(en.clarifyAnswered)).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: en.clarifySend })).toBeNull();
  });
});

describe('/model', () => {
  it('opens a picker of the chat’s models; a pick sets the chat’s model, writes a line and sends nothing', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    const box = await screen.findByRole('textbox', { name: en.chatPromptLabel });
    const user = userEvent.setup();
    await user.type(box, '/model');
    const picker = screen.getByRole('group', { name: en.slashModelTitle });
    expect(within(picker).getByRole('button', { name: en.chatModelDefault })).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(picker).getByRole('button', { name: en.chatModelSonnet }));
    await waitFor(() => expect(bridge.modelSets).toEqual([{ threadId: THREAD.id, model: 'sonnet' }]));
    expect(await screen.findByText(en.chatModelChanged.replace('{model}', 'Sonnet'))).toBeInTheDocument();
    expect(box).toHaveValue('');
    expect(bridge.sent).toEqual([]);
    expect(screen.queryByRole('group', { name: en.slashModelTitle })).toBeNull();
  });

  it('/model <name> picks it at once; an unknown name says so and sends nothing', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    await screen.findByRole('textbox', { name: en.chatPromptLabel });
    await typeAndSend('/model gpt-9');
    await waitFor(() => expect(document.querySelector('.chat-slash-note')).toHaveTextContent('gpt-9'));
    expect(document.querySelector('.chat-slash-note')).toHaveTextContent(en.slashModelUnknown.split('{name}')[0] as string);
    expect(screen.getByRole('textbox', { name: en.chatPromptLabel })).toHaveValue('/model gpt-9');
    expect(bridge.modelSets).toEqual([]);

    const user = userEvent.setup();
    await user.clear(screen.getByRole('textbox', { name: en.chatPromptLabel }));
    await user.keyboard('/model haiku{Enter}');
    await waitFor(() => expect(bridge.modelSets).toEqual([{ threadId: THREAD.id, model: 'haiku' }]));
    expect(bridge.sent).toEqual([]);
  });
});

describe('/model', () => {
  it('in a new chat, sets the pick that goes with thread.create', async () => {
    const bridge = createMockBridge({ reply: 'manual' });
    const onThreadCreated = vi.fn();
    render(<ChatView bridge={bridge} threadId={null} onThreadCreated={onThreadCreated} />);
    await typeAndSend('/model opus');
    expect(screen.getByRole('button', { name: `${en.chatModelLabel}: ${en.chatModelOpus}` })).toBeInTheDocument();
    expect(screen.getByText(en.slashModelPicked.replace('{model}', 'Opus'))).toBeInTheDocument();
    expect(onThreadCreated).not.toHaveBeenCalled();
    await typeAndSend('start');
    await waitFor(() => expect(onThreadCreated).toHaveBeenCalledTimes(1));
    const r = (await bridge.invoke('thread.list', {})) as { data: { id: string; model?: string }[] };
    expect(r.data.find((t) => t.id === onThreadCreated.mock.calls[0]?.[0])?.model).toBe('opus');
  });

  it("a bot's chat keeps its bot's model: a note, no picker, nothing sent", async () => {
    const bot = SAMPLE_BOTS[0] as (typeof SAMPLE_BOTS)[number];
    const bridge = createMockBridge({ reply: 'manual', bots: SAMPLE_BOTS });
    render(<ChatView bridge={bridge} threadId={null} bot={{ id: bot.id, name: bot.name }} />);
    const user = userEvent.setup();
    await user.type(screen.getByRole('textbox', { name: en.chatPromptLabel }), '/model');
    expect(screen.queryByRole('group', { name: en.slashModelTitle })).toBeNull();
    await user.keyboard(' opus{Enter}');
    expect(screen.getByText(en.slashModelBot)).toBeInTheDocument();
    expect(bridge.sent).toEqual([]);
    expect(bridge.modelSets).toEqual([]);
  });

  it("a saved bot's chat gets the same note for /model, not a request to pick one", async () => {
    const bot = SAMPLE_BOTS[0] as (typeof SAMPLE_BOTS)[number];
    const thread = { ...THREAD, botId: bot.id };
    const bridge = createMockBridge({ threads: [thread], bots: SAMPLE_BOTS, reply: 'manual' });
    render(<ChatView bridge={bridge} threadId={thread.id} />);
    const user = userEvent.setup();
    await screen.findByRole('button', { name: `${en.chatModeLabel}: ${en.chatModeBot}` });
    await user.type(screen.getByRole('textbox', { name: en.chatPromptLabel }), '/model{Enter}');
    expect(screen.getByText(en.slashModelBot)).toBeInTheDocument();
    expect(screen.queryByText(en.slashModelChoose)).toBeNull();
    expect(bridge.modelSets).toEqual([]);
  });
});

describe('the open chat’s mode and model, in the composer', () => {
  const modeOf = async (bridge: MockBridge, threadId: string) =>
    ((await bridge.invoke('thread.get', { threadId })) as { data?: { mode?: string } }).data?.mode;

  it('shows the mode and model; the mode changes after the first message, and Full access warns first', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    const mode = await screen.findByRole('button', { name: `${en.chatModeLabel}: ${en.chatModeAskRisky}` });
    expect(screen.getByRole('button', { name: `${en.chatModelLabel}: ${en.chatModelDefault}` })).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(mode);
    expect(mode).toHaveAttribute('aria-expanded', 'true');
    await user.click(screen.getByRole('menuitemradio', { name: en.chatModeAskAlways }));
    expect(await screen.findByText(en.chatModeChanged.replace('{mode}', en.chatModeAskAlways))).toBeInTheDocument();
    expect(await modeOf(bridge, THREAD.id)).toBe('ask_always');
    await user.click(mode);
    await user.click(screen.getByRole('menuitemradio', { name: en.chatModeFull }));
    expect(screen.getByText(en.chatModeFullWarning)).toBeInTheDocument();
    expect(await modeOf(bridge, THREAD.id)).toBe('ask_always');
    await user.click(screen.getByRole('button', { name: en.chatModeFullConfirm }));
    expect(await screen.findByText(en.chatModeChanged.replace('{mode}', en.chatModeFull))).toBeInTheDocument();
    expect(await modeOf(bridge, THREAD.id)).toBe('full_access');
    expect(mode).toHaveAccessibleName(`${en.chatModeLabel}: ${en.chatModeFull}`);
    expect(bridge.sent).toEqual([]);
  });

  it('the model changes there too', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: `${en.chatModelLabel}: ${en.chatModelDefault}` }));
    await user.click(screen.getByRole('menuitemradio', { name: en.chatModelHaiku }));
    await waitFor(() => expect(bridge.modelSets).toEqual([{ threadId: THREAD.id, model: 'haiku' }]));
    expect(await screen.findByText(en.chatModelChanged.replace('{model}', 'Haiku'))).toBeInTheDocument();
  });

  it('a bot’s chat shows its mode only; going back to the bot’s level clears the chat’s own', async () => {
    const bot = SAMPLE_BOTS[0] as (typeof SAMPLE_BOTS)[number];
    const thread = { ...THREAD, botId: bot.id, mode: 'ask_always' as const };
    const bridge = createMockBridge({ threads: [thread], bots: SAMPLE_BOTS, reply: 'manual' });
    // A saved bot chat: App no longer passes `bot`, so the view reads it from the thread.
    render(<ChatView bridge={bridge} threadId={thread.id} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: `${en.chatModeLabel}: ${en.chatModeAskAlways}` }));
    expect(screen.queryByRole('button', { name: new RegExp(`^${en.chatModelLabel}: `) })).toBeNull();
    await user.click(screen.getByRole('menuitemradio', { name: en.chatModeBot }));
    expect(await screen.findByRole('button', { name: `${en.chatModeLabel}: ${en.chatModeBot}` })).toBeInTheDocument();
    expect(await modeOf(bridge, thread.id)).toBeUndefined();
  });
});
