/**
 * P8-F2 in the chat: the todo card (a run's checklist, updated in place), the clarify card (a
 * question with choices, answered only by the person's press) and the `/model` slash command.
 */
import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { ChatView } from '../src/chat/ChatView';
import type { ThreadSummary } from '../src/bridge';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS, type MockBridge, type MockStoredTool } from '../src/mockBridge';
import { I18nProvider, type Locale } from '../src/i18n';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';

const THREAD = SAMPLE_THREADS[0] as ThreadSummary;
const COPY = { ar, en } as const;

const inLocale = (locale: Locale, ui: ReactNode) => render(<I18nProvider locale={locale}>{ui}</I18nProvider>);

async function typeAndSend(locale: Locale, text: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole('textbox', { name: COPY[locale].chatPromptLabel }));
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

describe.each(['ar', 'en'] as const)('todo card (%s)', (locale) => {
  const c = COPY[locale];

  it('shows the run’s latest checklist as one card that updates in place, not as tool rows', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    inLocale(locale, <ChatView bridge={bridge} threadId={THREAD.id} />);
    await screen.findByRole('textbox', { name: c.chatPromptLabel });
    await typeAndSend(locale, 'plan it');
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    emit(bridge, 'r1', { seq: 0, ...todoCall('t1', ['in_progress', 'pending', 'pending']) });
    const card = await screen.findByRole('region', { name: c.todoCardTitle });
    expect(within(card).getByText(c.todoCardProgress.replace('{done}', '0').replace('{total}', '3'))).toBeInTheDocument();
    expect(within(card).getByText(c.todoInProgress)).toBeInTheDocument();

    emit(bridge, 'r1', { seq: 1, ...todoCall('t2', ['completed', 'completed', 'in_progress']) });
    await waitFor(() => expect(within(card).getByText(c.todoCardProgress.replace('{done}', '2').replace('{total}', '3'))).toBeInTheDocument());
    expect(screen.getAllByRole('region', { name: c.todoCardTitle })).toHaveLength(1);
    expect(card.querySelectorAll('li[data-status="done"]')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /TodoWrite/ })).toBeNull();
    expect(screen.queryByText('TodoWrite')).toBeNull();

    emit(bridge, 'r1', { seq: 2, type: 'tool_call', toolCallId: 'b1', name: 'Bash', input: { command: 'ls' } });
    emit(bridge, 'r1', { seq: 3, type: 'result', status: 'completed' });
    // Other steps keep their rows; the card stays after the run ends.
    await waitFor(() => expect(screen.getByText(c.chatReplyDone)).toBeInTheDocument());
    expect(screen.getByRole('region', { name: c.todoCardTitle })).toBeInTheDocument();
    expect(screen.getByText('Bash')).toBeInTheDocument();
  });
});

describe('todo card', () => {
  it('reads a stored reply’s checklist with tool.get and shows engine text as text, isolated', async () => {
    const tools: MockStoredTool[] = [
      { name: 'TodoWrite', input: { todos: [{ content: 'old', status: 'pending' }] }, status: 'done' },
      { name: 'TodoWrite', input: { todos: [{ content: '<img src=x onerror=alert(1)>', status: 'completed' }, { content: 'اكتب الملخص', status: 'pending' }] }, status: 'done' },
    ];
    const bridge = createMockBridge({
      threads: SAMPLE_THREADS,
      messages: { [THREAD.id]: [{ role: 'user', text: 'go' }, { role: 'assistant', text: 'done', tools }] },
    });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    const card = await screen.findByRole('region', { name: ar.todoCardTitle });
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
    expect(await screen.findByRole('button', { name: /TodoWrite/ })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: ar.todoCardTitle })).toBeNull();
  });

  it('plays the mock’s todo script end to end', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'todo', stepMs: 1 });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    await screen.findByRole('textbox', { name: ar.chatPromptLabel });
    await typeAndSend('ar', 'رتّب العمل');
    const card = await screen.findByRole('region', { name: ar.todoCardTitle });
    await waitFor(() => expect(within(card).getByText(ar.todoCardProgress.replace('{done}', '1').replace('{total}', '3'))).toBeInTheDocument());
  });
});

describe.each(['ar', 'en'] as const)('clarify card (%s)', (locale) => {
  const c = COPY[locale];

  it('shows the question with its choices, never answers, and sends the person’s pick as their next message', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'clarify', stepMs: 1 });
    inLocale(locale, <ChatView bridge={bridge} threadId={THREAD.id} />);
    await screen.findByRole('textbox', { name: c.chatPromptLabel });
    const user = await typeAndSend(locale, 'write a report');
    const card = await screen.findByRole('form', { name: c.clarifyTitle });
    expect(within(card).getByRole('group', { name: /أي صيغة تفضّل للتقرير؟/ })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText(c.clarifyHint)).toBeInTheDocument());
    // The run is over: the card now sits under the stored reply.
    const open = screen.getByRole('form', { name: c.clarifyTitle });
    // Nothing goes out on its own.
    await new Promise((r) => setTimeout(r, 30));
    expect(bridge.sent.map((s) => s.text)).toEqual(['write a report']);

    const send = within(open).getByRole('button', { name: c.clarifySend });
    expect(send).toHaveAttribute('aria-disabled', 'true');
    const short = within(open).getByRole('button', { name: /ملخص قصير/ });
    await user.click(short);
    expect(short).toHaveAttribute('aria-pressed', 'true');
    await user.click(send);
    await waitFor(() => expect(bridge.sent.map((s) => s.text)).toEqual(['write a report', 'ملخص قصير']));
    // Answered: the choices are closed.
    await waitFor(() => expect(within(screen.getAllByRole('form', { name: c.clarifyTitle })[0] as HTMLElement).getByText(c.clarifyAnswered)).toBeInTheDocument());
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
    await screen.findByRole('textbox', { name: ar.chatPromptLabel });
    const user = await typeAndSend('ar', 'go');
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    emit(bridge, 'r1', { seq: 0, ...ask });
    const card = await screen.findByRole('form', { name: ar.clarifyTitle });
    expect(within(card).getByRole('button', { name: 'Blue' })).toBeDisabled();
    expect(within(card).getByText(ar.clarifyWaiting)).toBeInTheDocument();
    emit(bridge, 'r1', { seq: 1, type: 'result', status: 'completed' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Blue' })).toBeEnabled());
    const open = screen.getByRole('form', { name: ar.clarifyTitle });
    await user.type(within(open).getByRole('textbox', { name: ar.clarifyOwnLabel }), 'Green, please');
    await user.click(within(open).getByRole('button', { name: ar.clarifySend }));
    await waitFor(() => expect(bridge.sent.map((s) => s.text)).toEqual(['go', 'Green, please']));
  });

  it('an old question in history is shown as answered once the person wrote after it', async () => {
    const tools: MockStoredTool[] = [{ name: 'AskUserQuestion', input: ask.input, status: 'error' }];
    const bridge = createMockBridge({
      threads: SAMPLE_THREADS,
      messages: { [THREAD.id]: [{ role: 'user', text: 'go' }, { role: 'assistant', text: '', tools }, { role: 'user', text: 'Gold' }] },
    });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    const card = await screen.findByRole('form', { name: ar.clarifyTitle });
    expect(within(card).getByText(ar.clarifyAnswered)).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: ar.clarifySend })).toBeNull();
  });
});

describe.each(['ar', 'en'] as const)('/model (%s)', (locale) => {
  const c = COPY[locale];

  it('opens a picker of the chat’s models; a pick sets the chat’s model, writes a line and sends nothing', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    inLocale(locale, <ChatView bridge={bridge} threadId={THREAD.id} />);
    const box = await screen.findByRole('textbox', { name: c.chatPromptLabel });
    const user = userEvent.setup();
    await user.type(box, '/model');
    const picker = screen.getByRole('group', { name: c.slashModelTitle });
    expect(within(picker).getByRole('button', { name: c.chatModelDefault })).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(picker).getByRole('button', { name: c.chatModelSonnet }));
    await waitFor(() => expect(bridge.modelSets).toEqual([{ threadId: THREAD.id, model: 'sonnet' }]));
    expect(await screen.findByText(c.chatModelChanged.replace('{model}', 'Sonnet'))).toBeInTheDocument();
    expect(box).toHaveValue('');
    expect(bridge.sent).toEqual([]);
    expect(screen.queryByRole('group', { name: c.slashModelTitle })).toBeNull();
  });

  it('/model <name> picks it at once; an unknown name says so and sends nothing', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    inLocale(locale, <ChatView bridge={bridge} threadId={THREAD.id} />);
    await screen.findByRole('textbox', { name: c.chatPromptLabel });
    await typeAndSend(locale, '/model gpt-9');
    await waitFor(() => expect(document.querySelector('.chat-slash-note')).toHaveTextContent('gpt-9'));
    expect(document.querySelector('.chat-slash-note')).toHaveTextContent(c.slashModelUnknown.split('{name}')[0] as string);
    expect(screen.getByRole('textbox', { name: c.chatPromptLabel })).toHaveValue('/model gpt-9');
    expect(bridge.modelSets).toEqual([]);

    const user = userEvent.setup();
    await user.clear(screen.getByRole('textbox', { name: c.chatPromptLabel }));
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
    await typeAndSend('ar', '/model opus');
    expect(screen.getByRole('combobox', { name: ar.chatModelLabel })).toHaveValue('opus');
    expect(screen.getByText(ar.slashModelPicked.replace('{model}', 'Opus'))).toBeInTheDocument();
    expect(onThreadCreated).not.toHaveBeenCalled();
    await typeAndSend('ar', 'ابدأ');
    await waitFor(() => expect(onThreadCreated).toHaveBeenCalledTimes(1));
    const r = (await bridge.invoke('thread.list', {})) as { data: { id: string; model?: string }[] };
    expect(r.data.find((t) => t.id === onThreadCreated.mock.calls[0]?.[0])?.model).toBe('opus');
  });

  it("a bot's chat keeps its bot's model: a note, no picker, nothing sent", async () => {
    const bot = SAMPLE_BOTS[0] as (typeof SAMPLE_BOTS)[number];
    const bridge = createMockBridge({ reply: 'manual', bots: SAMPLE_BOTS });
    render(<ChatView bridge={bridge} threadId={null} bot={{ id: bot.id, name: bot.name }} />);
    const user = userEvent.setup();
    await user.type(screen.getByRole('textbox', { name: ar.chatPromptLabel }), '/model');
    expect(screen.queryByRole('group', { name: ar.slashModelTitle })).toBeNull();
    await user.keyboard(' opus{Enter}');
    expect(screen.getByText(ar.slashModelBot)).toBeInTheDocument();
    expect(bridge.sent).toEqual([]);
    expect(bridge.modelSets).toEqual([]);
  });

  it("a saved bot's chat gets the same note for /model, not a request to pick one", async () => {
    const bot = SAMPLE_BOTS[0] as (typeof SAMPLE_BOTS)[number];
    const thread = { ...THREAD, botId: bot.id };
    const bridge = createMockBridge({ threads: [thread], bots: SAMPLE_BOTS, reply: 'manual' });
    render(<ChatView bridge={bridge} threadId={thread.id} />);
    const user = userEvent.setup();
    await screen.findByRole('button', { name: ar.chatHeadMode.replace('{mode}', ar.chatModeBot) });
    await user.type(screen.getByRole('textbox', { name: ar.chatPromptLabel }), '/model{Enter}');
    expect(screen.getByText(ar.slashModelBot)).toBeInTheDocument();
    expect(screen.queryByText(ar.slashModelChoose)).toBeNull();
    expect(bridge.modelSets).toEqual([]);
  });
});

describe.each(['ar', 'en'] as const)('the open chat’s header mode and model (%s)', (locale) => {
  const c = COPY[locale];
  const modeOf = async (bridge: MockBridge, threadId: string) =>
    ((await bridge.invoke('thread.get', { threadId })) as { data?: { mode?: string } }).data?.mode;

  it('shows the mode and model; the mode changes after the first message, and Full access warns first', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    inLocale(locale, <ChatView bridge={bridge} threadId={THREAD.id} />);
    const head = await screen.findByRole('button', {
      name: c.chatHeadModeModel.replace('{mode}', c.chatModeAskRisky).replace('{model}', c.chatModelDefault),
    });
    const user = userEvent.setup();
    await user.click(head);
    expect(head).toHaveAttribute('aria-expanded', 'true');
    const mode = screen.getByRole('combobox', { name: c.chatModeLabel });
    await user.selectOptions(mode, 'ask_always');
    expect(await screen.findByText(c.chatModeChanged.replace('{mode}', c.chatModeAskAlways))).toBeInTheDocument();
    expect(await modeOf(bridge, THREAD.id)).toBe('ask_always');
    await user.selectOptions(mode, 'full_access');
    expect(screen.getByText(c.chatModeFullWarning)).toBeInTheDocument();
    expect(await modeOf(bridge, THREAD.id)).toBe('ask_always');
    await user.click(screen.getByRole('button', { name: c.chatModeFullConfirm }));
    expect(await screen.findByText(c.chatModeChanged.replace('{mode}', c.chatModeFull))).toBeInTheDocument();
    expect(await modeOf(bridge, THREAD.id)).toBe('full_access');
    expect(
      screen.getByRole('button', { name: c.chatHeadModeModel.replace('{mode}', c.chatModeFull).replace('{model}', c.chatModelDefault) }),
    ).toBeInTheDocument();
    expect(bridge.sent).toEqual([]);
  });

  it('the model changes from the header too', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    inLocale(locale, <ChatView bridge={bridge} threadId={THREAD.id} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: new RegExp(c.chatModelDefault) }));
    await user.selectOptions(screen.getByRole('combobox', { name: c.chatModelLabel }), 'haiku');
    await waitFor(() => expect(bridge.modelSets).toEqual([{ threadId: THREAD.id, model: 'haiku' }]));
    expect(await screen.findByText(c.chatModelChanged.replace('{model}', 'Haiku'))).toBeInTheDocument();
  });

  it('a bot’s chat shows its mode only; going back to the bot’s level clears the chat’s own', async () => {
    const bot = SAMPLE_BOTS[0] as (typeof SAMPLE_BOTS)[number];
    const thread = { ...THREAD, botId: bot.id, mode: 'ask_always' as const };
    const bridge = createMockBridge({ threads: [thread], bots: SAMPLE_BOTS, reply: 'manual' });
    // A saved bot chat: App no longer passes `bot`, so the view reads it from the thread.
    inLocale(locale, <ChatView bridge={bridge} threadId={thread.id} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: c.chatHeadMode.replace('{mode}', c.chatModeAskAlways) }));
    expect(screen.queryByRole('combobox', { name: c.chatModelLabel })).toBeNull();
    await user.selectOptions(screen.getByRole('combobox', { name: c.chatModeLabel }), '');
    expect(await screen.findByRole('button', { name: c.chatHeadMode.replace('{mode}', c.chatModeBot) })).toBeInTheDocument();
    expect(await modeOf(bridge, thread.id)).toBeUndefined();
  });
});
