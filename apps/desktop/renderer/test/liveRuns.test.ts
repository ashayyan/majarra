import { describe, expect, it } from 'vitest';
import { askLine, NO_RUNS, runsReducer, type RunsAction } from '../src/shell/liveRuns';
import type { RunEvent } from '../src/chat/chatState';

const base = { runId: 'r1', seq: 1, ts: '2026-12-24T10:00:00.000Z' };
const event = (e: object, over: Partial<Extract<RunsAction, { type: 'event' }>> = {}): RunsAction => ({
  type: 'event',
  threadId: 't1',
  botId: null,
  at: 1000,
  event: { ...base, ...e } as unknown as RunEvent,
  ...over,
});
const play = (...actions: RunsAction[]) => actions.reduce(runsReducer, NO_RUNS);
const only = (state: ReturnType<typeof play>) => [...state.runs.values()][0];

describe('what is running now', () => {
  it('counts a run of a plain chat too, from its first event to its end', () => {
    const live = play(event({ type: 'text_delta', text: 'Hi' }));
    expect(only(live)).toMatchObject({ threadId: 't1', botId: null, doing: 'writing', since: 1000 });
    expect(runsReducer(live, event({ type: 'result', status: 'completed' })).runs.size).toBe(0);
  });

  it('says what the bot does, from the tool it uses', () => {
    expect(only(play(event({ type: 'tool_call', toolCallId: 'c', name: 'Read', input: { file_path: 'prices.csv' } })))).toMatchObject({
      doing: 'tool',
      act: 'reading',
      line: 'prices.csv',
    });
  });

  it('knows what kind of work each tool is, so the row can say it with a verb', () => {
    const act = (name: string, input: object = {}) => only(play(event({ type: 'tool_call', toolCallId: 'c', name, input })));
    expect(act('WebFetch', { url: 'https://www.example.com/prices' })).toMatchObject({ act: 'reading', line: 'example.com/prices' });
    expect(act('Bash', { command: 'pnpm build' })).toMatchObject({ act: 'running', line: 'pnpm build' });
    expect(act('WebSearch', { query: 'studio prices' })).toMatchObject({ act: 'searching', line: 'studio prices' });
    expect(act('Grep', { pattern: 'TODO' })).toMatchObject({ act: 'searching', line: 'TODO' });
    expect(act('Edit', { file_path: 'a.html' })).toMatchObject({ act: 'editing', line: 'a.html' });
  });

  it('says the step in plain words when it has nothing to point at, never the name of a tool', () => {
    const run = (name: string, input: object = {}) => only(play(event({ type: 'tool_call', toolCallId: 'c', name, input })));
    for (const [name, input, line] of [
      ['Bash', {}, 'Running a command'],
      ['mcp__vercel__get_deployment', { id: 'dpl_1' }, 'Checking a Vercel deployment'],
      ['calendar_sync', {}, 'Using calendar sync'],
      // What a helper is asked is not something the bot uses.
      ['Task', { description: 'Check the prices' }, 'Asking a helper'],
    ] as const) {
      expect(run(name, input)).toMatchObject({ doing: 'tool', line });
      expect(run(name, input)?.act).toBeUndefined();
    }
  });

  it('counts how long it waits from the question, not from the start of the run', () => {
    const asks = { type: 'approval_request', approvalId: 'a', toolCallId: 'c', tool: 'Bash', summary: 'Buy it?', risk: 'high' };
    const asked = play(event({ type: 'text_delta', text: 'Hi' }), event(asks, { at: 9000 }));
    expect(only(asked)).toMatchObject({ since: 1000, asked: 9000 });
    // A usage line while it waits does not start the count again.
    expect(only(runsReducer(asked, event({ type: 'usage', inputTokens: 1, outputTokens: 1 }, { at: 12_000 })))).toMatchObject({ asked: 9000 });
  });

  it('waits for the person until the next step, and says what for', () => {
    const asked = play(event({ type: 'approval_request', approvalId: 'a', toolCallId: 'c', tool: 'Bash', summary: 'pnpm publish', risk: 'high' }));
    expect(only(asked)).toMatchObject({ doing: 'waiting', line: 'Wants to run pnpm publish' });
    expect(only(runsReducer(asked, event({ type: 'usage', inputTokens: 1, outputTokens: 1 })))).toMatchObject({ doing: 'waiting' });
    expect(only(runsReducer(asked, event({ type: 'text_delta', text: 'Bought' })))).toMatchObject({ doing: 'writing', line: null });
  });

  it('says what is wanted in words, never the data a tool was called with', () => {
    expect(askLine('Bash', 'dir')).toBe('Wants to run dir');
    expect(askLine('Edit', 'notes.md')).toBe('Wants to change this file: notes.md');
    expect(askLine('mcp__gmail__send_email', '{"to":"a@b.example"}')).toBe('Wants to send this with Gmail');
  });

  it('gives the same object back for streamed text, so nothing renders again', () => {
    const live = play(event({ type: 'text_delta', text: 'Hi' }));
    expect(runsReducer(live, event({ type: 'text_delta', text: ' there' }))).toBe(live);
  });

  it('is not woken by a late event of a run that ended', () => {
    const ended = play(event({ type: 'text_delta', text: 'Hi' }), event({ type: 'error', code: 'UNKNOWN' }));
    expect(runsReducer(ended, event({ type: 'usage', inputTokens: 1, outputTokens: 1 })).runs.size).toBe(0);
  });

  it('takes in the approvals that waited since before the app opened', () => {
    const state = play({ type: 'pending', items: [{ runId: 'r7', threadId: 't2', botId: 'b1', line: 'Send it?', at: 5 }] });
    expect(only(state)).toMatchObject({ threadId: 't2', botId: 'b1', doing: 'waiting', line: 'Send it?' });
  });

  describe('once the person has answered', () => {
    const ask = (approvalId: string, summary: string) => ({ type: 'approval_request', approvalId, toolCallId: 'c', tool: 'Bash', summary, risk: 'high' });
    const answered = (over: Partial<Extract<RunsAction, { type: 'answered' }>> = {}): RunsAction => ({ type: 'answered', runId: 'r1', approved: true, left: [], at: 2000, ...over });
    const build = event({ type: 'tool_call', toolCallId: 'c', name: 'Bash', input: { command: 'pnpm build' } });

    it('is at work on that step again, with no further event', () => {
      const run = only(play(build, event(ask('a', 'pnpm build')), answered()));
      expect(run).toMatchObject({ doing: 'tool', act: 'running', line: 'pnpm build' });
      expect(run?.asked).toBeUndefined();
    });

    it('does not say it runs what the person refused, nor a step it never saw', () => {
      expect(only(play(build, event(ask('a', 'pnpm build')), answered({ approved: false })))).toMatchObject({ doing: 'thinking', line: null });
      expect(only(play({ type: 'pending', items: [{ runId: 'r1', threadId: 't2', botId: 'b1', line: 'Send it?', at: 5 }] }, answered()))).toMatchObject({ doing: 'thinking', line: null });
    });

    it('still waits while another question of the run is open, and says that one', () => {
      const state = play(event(ask('a', 'Buy it?')), event(ask('b', 'Send it?')), answered({ left: ['Buy it?'] }));
      expect(only(state)).toMatchObject({ doing: 'waiting', line: 'Buy it?' });
    });

    it('keeps a question asked after that answer', () => {
      expect(only(play(event(ask('b', 'Send it?'), { at: 3000 }), answered()))).toMatchObject({ doing: 'waiting', line: 'Wants to run Send it?' });
    });

    it('leaves a run that waits for nothing, or that ended, as it was', () => {
      const live = play(event({ type: 'text_delta', text: 'Hi' }));
      expect(runsReducer(live, answered())).toBe(live);
      expect(runsReducer(NO_RUNS, answered())).toBe(NO_RUNS);
    });
  });
});
