/**
 * UX-4: the run panel's step log is kept in chatState, from the same ordered events the thread
 * uses. Steps: thinking → reply / tool / approval → how the run ended, with times from `at`.
 */
import { describe, expect, it } from 'vitest';
import { chatReducer, initialChat, type ChatState, type RunEvent } from '../src/chat/chatState';
import { activityView, type StepView } from '../src/chat/activity';

const RUN = 'run-1';
const ev = (seq: number, body: Record<string, unknown>) => ({ runId: RUN, seq, ...body }) as RunEvent;
const delta = (seq: number, text = 'x') => ev(seq, { type: 'text_delta', text });
const tool = (seq: number, id: string, name = 'shell', input: unknown = { command: 'dir' }) =>
  ev(seq, { type: 'tool_call', toolCallId: id, name, input });
const ask = (seq: number, toolCallId: string) =>
  ev(seq, { type: 'approval_request', approvalId: `ap-${toolCallId}`, toolCallId, tool: 'shell', summary: 'dir', risk: 'high' });
const usage = (seq: number, extra: Record<string, unknown> = {}) =>
  ev(seq, { type: 'usage', inputTokens: 30, outputTokens: 10, ...extra });
const end = (seq: number, status: 'completed' | 'cancelled' = 'completed') => ev(seq, { type: 'result', status });

function sending(at = 1000): ChatState {
  const s = chatReducer(initialChat(null), { type: 'loaded', messages: [] });
  return chatReducer(s, { type: 'submit', localId: 'local-1', text: 'go', at });
}
const feed = (s: ChatState, at: number, ...events: RunEvent[]) => chatReducer(s, { type: 'events', events, at });

/** FakeEngine's approval script: text, a shell tool, its gate, then (after Allow) text, usage, result. */
function approvalScript(decision: 'approved' | 'denied' = 'approved'): ChatState {
  let s = sending(1000);
  s = feed(s, 1400, delta(0, 'I need to run a command.'));
  s = feed(s, 1600, tool(1, 'tc-shell'), ask(2, 'tc-shell'));
  s = chatReducer(s, { type: 'deciding', approvalId: 'ap-tc-shell' });
  s = chatReducer(s, { type: 'decided', approvalId: 'ap-tc-shell', outcome: decision });
  s = feed(s, 4600, delta(3, 'The command ran.'));
  return feed(s, 5000, usage(4, { cacheReadTokens: 200, costUsd: 0.0042 }), end(5));
}

const brief = (steps: readonly StepView[]) => steps.map((s) => [s.kind, s.status, s.ms]);

describe('run activity (UX-4)', () => {
  it('has no activity before the first prompt', () => {
    expect(initialChat(null).activity).toBeNull();
    expect(activityView(initialChat(null))).toBeNull();
  });

  it('starts with a thinking step as the prompt goes out', () => {
    const view = activityView(sending(1000));
    expect(view?.live).toBe(true);
    expect(brief(view?.steps ?? [])).toEqual([['thinking', 'active', null]]);
  });

  it('builds the timeline of the FakeEngine approval script', () => {
    const view = activityView(approvalScript());
    expect(view?.live).toBe(false);
    expect(brief(view?.steps ?? [])).toEqual([
      ['thinking', 'done', 400],
      ['reply', 'done', 200],
      ['tool', 'done', 3000],
      ['approval', 'approved', 3000],
      ['reply', 'done', 400],
      ['end', 'completed', null],
    ]);
    const shell = view?.steps[2];
    expect(shell?.tool).toEqual({ name: 'shell', target: 'dir', kind: 'shell' });
    expect(view?.steps[3]?.summary).toBe('dir');
    expect(view?.elapsedMs).toBe(4000);
    expect(view?.usage).toEqual({ inputTokens: 30, outputTokens: 10, cacheTokens: 200, costUsd: 0.0042, costEstimated: false, planUnits: [] });
  });

  it('shows a denied gate and its tool as denied', () => {
    const view = activityView(approvalScript('denied'));
    expect(view?.steps.find((s) => s.kind === 'tool')?.status).toBe('denied');
    expect(view?.steps.find((s) => s.kind === 'approval')?.status).toBe('denied');
  });

  it('marks the tool waiting while its gate is open, and the gate as the active step', () => {
    let s = feed(sending(), 1200, tool(0, 'tc-shell'), ask(1, 'tc-shell'));
    let view = activityView(s);
    expect(brief(view?.steps ?? [])).toEqual([
      ['thinking', 'done', 200],
      ['tool', 'waiting', null],
      ['approval', 'waiting', null],
    ]);
    expect(view?.activeIndex).toBe(2);
    s = chatReducer(s, { type: 'deciding', approvalId: 'ap-tc-shell' });
    view = activityView(s);
    expect(view?.steps[2]?.status).toBe('waiting');
  });

  it('keeps the same activity object for every delta of one stretch of text', () => {
    const s1 = feed(sending(), 1100, delta(0, 'a'));
    const s2 = feed(s1, 1200, delta(1, 'b'), delta(2, 'c'));
    expect(s2.activity).toBe(s1.activity);
    expect(s2.approvals).toBe(s1.approvals);
    expect(activityView(s2)).toBe(activityView(s1));
  });

  it('ends open steps as stopped when the run is cancelled', () => {
    const s = feed(feed(sending(), 1100, tool(0, 'tc-1', 'Bash', { command: 'pnpm test' })), 1900, end(1, 'cancelled'));
    expect(brief(activityView(s)?.steps ?? [])).toEqual([
      ['thinking', 'done', 100],
      ['tool', 'stopped', 800],
      ['end', 'cancelled', null],
    ]);
  });

  it('ends with the error code when the run fails', () => {
    const s = feed(sending(), 1300, delta(0), ev(1, { type: 'error', code: 'NETWORK', message: 'ECONNRESET', retryable: true }));
    const view = activityView(s);
    expect(view?.steps.at(-1)).toMatchObject({ kind: 'end', status: 'error', error: 'NETWORK' });
    expect(view?.live).toBe(false);
  });

  it('adds usage events up, cache reads and writes together', () => {
    const s = feed(sending(), 1100, usage(0, { cacheWriteTokens: 5 }), usage(1, { cacheReadTokens: 7, costUsd: 0.01 }));
    expect(activityView(s)?.usage).toEqual({
      inputTokens: 60,
      outputTokens: 20,
      cacheTokens: 12,
      costUsd: 0.01,
      costEstimated: false,
      planUnits: [],
    });
  });

  it('marks an estimated cost and sums plan units per unit (P3-B11)', () => {
    const s = feed(
      sending(),
      1100,
      usage(0, { costUsd: 0.02, costEstimated: true, planUnits: { unit: 'premium_request', amount: 1 } }),
      usage(1, { planUnits: { unit: 'premium_request', amount: 0.5 } }),
      usage(2, { planUnits: { unit: 'acu', amount: 2 } }),
    );
    expect(activityView(s)?.usage).toMatchObject({
      costUsd: 0.02,
      costEstimated: true,
      planUnits: [
        { unit: 'premium_request', amount: 1.5 },
        { unit: 'acu', amount: 2 },
      ],
    });
  });

  it('leaves times out when the view gave none', () => {
    let s = chatReducer(chatReducer(initialChat(null), { type: 'loaded', messages: [] }), {
      type: 'submit',
      localId: 'l',
      text: 'go',
    });
    s = chatReducer(s, { type: 'event', event: tool(0, 'tc-1') });
    const view = activityView(s);
    expect(view?.steps[0]?.ms).toBeNull();
    expect(view?.startedAt).toBeNull();
  });

  it('starts fresh for the next prompt', () => {
    const s = chatReducer(approvalScript(), { type: 'submit', localId: 'local-2', text: 'again', at: 9000 });
    expect(brief(activityView(s)?.steps ?? [])).toEqual([['thinking', 'active', null]]);
  });

  it('follows a run picked up at its approval after a reload', () => {
    const s = chatReducer(initialChat('t-1'), {
      type: 'loaded',
      messages: [{ id: 'm1', role: 'user', text: 'go' }],
      pending: [{ approvalId: 'ap-1', runId: RUN, toolCallId: 'tc-1', tool: 'shell', summary: 'dir', risk: 'high' }],
    });
    const view = activityView(s);
    expect(brief(view?.steps ?? [])).toEqual([['approval', 'waiting', null]]);
    expect(view?.live).toBe(true);
  });
});

describe('steps asked for at the same time', () => {
  const two = () => feed(sending(), 1600, tool(0, 'a'), tool(1, 'b'), tool(2, 'c'), ask(3, 'a'));
  const allow = (s: ChatState, id: string) => chatReducer(chatReducer(s, { type: 'deciding', approvalId: `ap-${id}` }), { type: 'decided', approvalId: `ap-${id}`, outcome: 'approved' });
  const inChat = (s: ChatState) => (s.run?.tools ?? s.messages.at(-1)?.tools ?? []).map((t) => t.state);
  const inPanel = (s: ChatState) => activityView(s)?.steps.filter((x) => x.kind === 'tool').map((x) => x.status);

  it('the ones after the one that waits have not started, and each has its turn', () => {
    let s = two();
    expect(inChat(s)).toEqual(['running', 'notStarted', 'notStarted']);
    expect(inPanel(s)).toEqual(['waiting', 'notStarted', 'notStarted']);
    // What the call used says nothing about them.
    s = feed(allow(s, 'a'), 1700, usage(4));
    expect(inChat(s).slice(1)).toEqual(['notStarted', 'notStarted']);
    s = feed(s, 1800, ask(5, 'b'));
    expect(inChat(s)).toEqual(['done', 'running', 'notStarted']);
    expect(inPanel(s)).toEqual(['done', 'waiting', 'notStarted']);
    s = feed(allow(s, 'b'), 1900, delta(6));
    expect(inChat(s)).toEqual(['done', 'done', 'done']);
    expect(inPanel(s)).toEqual(['done', 'done', 'done']);
  });

  it('are stopped with the run, and not one of them is left at its turn', () => {
    const s = feed(two(), 1700, end(4, 'cancelled'));
    expect(inChat(s)).toEqual(['stopped', 'stopped', 'stopped']);
    expect(inPanel(s)?.slice(1)).toEqual(['stopped', 'stopped']);
    expect(inChat(feed(two(), 1700, end(4)))).toEqual(['done', 'done', 'done']);
  });

  it('a step that was asked about before is not put back to its turn, nor is one from before the last words', () => {
    // Asked about in another order: b was allowed first.
    let s = allow(feed(sending(), 1600, tool(0, 'a'), tool(1, 'b'), ask(2, 'b')), 'b');
    s = feed(s, 1700, ask(3, 'a'));
    expect(inChat(s)).toEqual(['running', 'done']);
    // A server names the steps of every turn alike.
    s = feed(sending(), 1600, tool(0, 'call_0'), tool(1, 'call_1'), delta(2), tool(3, 'call_0'), ask(4, 'call_0'));
    expect(inChat(s)).toEqual(['running', 'done']);
    expect(inPanel(s)).toEqual(['waiting', 'done']);
  });
});
