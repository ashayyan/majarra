/** A server may name the steps of every run alike ('call_0'), so a step is known by its run and its id together. */
import { describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MajarraBridge, ThreadSummary } from '../src/bridge';
import { activityView } from '../src/chat/activity';
import { logRows } from '../src/chat/ChatLog';
import { ChatView } from '../src/chat/ChatView';
import { chatReducer, initialChat, type ChatState, type RunEvent } from '../src/chat/chatState';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import en from '../src/i18n/en.json';
import { yesTo } from './helpers';

vi.mock('../src/chat/ready', () => ({ CHAT_READY: true }));

const THREAD = SAMPLE_THREADS[0] as ThreadSummary;
type Step = Record<string, unknown> & { type: string };
const call = (command: string): Step => ({ type: 'tool_call', toolCallId: 'call_0', name: 'shell', input: { command } });
const ask = (n: number, summary: string): Step => ({ type: 'approval_request', approvalId: `ap-${n}`, toolCallId: 'call_0', tool: 'shell', summary, risk: 'high' });
const END: Step = { type: 'result', status: 'completed' };

const feed = (state: ChatState, runId: string, ...steps: Step[]) =>
  steps.reduce((s, step) => chatReducer(s, { type: 'event', event: { runId, seq: (s.run?.nextSeq ?? 0), ...step } as unknown as RunEvent }), state);
const say = (s: ChatState, n: number) => chatReducer(s, { type: 'submit', localId: `p-${n}`, text: 'go' });
const answer = (s: ChatState, n: number, outcome: 'approved' | 'denied') => chatReducer(chatReducer(s, { type: 'deciding', approvalId: `ap-${n}` }), { type: 'decided', approvalId: `ap-${n}`, outcome });

/** One run refused, the next allowed, both with a step called call_0. */
function refusedThenAllowed(): ChatState {
  let s = say(chatReducer(initialChat('t'), { type: 'loaded', messages: [] }), 1);
  s = feed(answer(feed(s, 'r1', call('del a'), ask(1, 'del a')), 1, 'denied'), 'r1', END);
  s = say(s, 2);
  return feed(answer(feed(s, 'r2', call('dir'), ask(2, 'dir')), 2, 'approved'), 'r2', { type: 'text_delta', text: 'The command ran.' });
}

describe('two runs whose steps have the same id', () => {
  it('the run panel says of a step what was answered to it', () => {
    const live = activityView(refusedThenAllowed());
    expect(live?.steps.find((s) => s.kind === 'tool')?.status).toBe('done');
  });

  it('a question whose run shows no step keeps its own line, whatever another run shows', () => {
    // The first run raised its question with no step before it.
    let s = say(chatReducer(initialChat('t'), { type: 'loaded', messages: [] }), 1);
    s = feed(answer(feed(s, 'r1', ask(1, 'del a')), 1, 'denied'), 'r1', END);
    s = { ...s, messages: [...s.messages, { id: 'r9', role: 'assistant', text: '', tools: [{ toolCallId: 'call_0', name: 'shell', input: {}, state: 'done' }] }] };
    expect(logRows(s, []).filter((r) => r.kind === 'approval')).toHaveLength(1);
  });

  it('the chat says Denied on the one that was refused and Allowed on the one that ran, and each keeps what it printed', async () => {
    const mock = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    let print: (payload: unknown) => void = () => undefined;
    const bridge: MajarraBridge = { ...mock, onToolOutput: (listener) => ((print = listener as typeof print), () => undefined) };
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    const user = userEvent.setup();
    const box = await screen.findByRole('textbox', { name: en.chatPromptLabel });
    const run = async (n: number, command: string, button: string) => {
      const send = (seq: number, step: Step) => act(() => mock.emit({ threadId: THREAD.id, event: { runId: `r${n}`, seq, ...step } }));
      await user.click(box);
      await user.keyboard('go{Enter}');
      await vi.waitFor(() => expect(mock.sent).toHaveLength(n));
      send(0, call(command));
      send(1, ask(n, command));
      await user.click(await screen.findByRole('button', { name: button }));
      await vi.waitFor(() => expect(mock.decisions).toHaveLength(n));
      act(() => print({ threadId: THREAD.id, runId: `r${n}`, toolCallId: 'call_0', chunk: `printed by ${command}` }));
      send(2, { type: 'text_delta', text: 'Over.' });
      send(3, END);
    };
    await run(1, 'del a', en.approvalDeny);
    await run(2, 'dir', yesTo('shell'));
    const first = await screen.findByRole('button', { name: new RegExp(`del a.*${en.toolDenied}`) });
    const second = await screen.findByRole('button', { name: new RegExp(`dir.*${en.stepApproved}`) });
    await user.click(second);
    expect(second).toHaveAttribute('aria-expanded', 'true');
    expect(first).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByLabelText(en.toolPrints).textContent).toBe('printed by dir');
  });
});
