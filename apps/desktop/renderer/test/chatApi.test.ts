import { describe, expect, it, vi } from 'vitest';
import type { MajarraBridge } from '../src/bridge';
import type { EngineErrorCode } from '../src/chat/chatState';
import { RUN_ERROR_COPY } from '../src/chat/runErrorCopy';
import en from '../src/i18n/en.json';
import { createThread, forkThread, getThread, getToolDetail, readRunEvent, sendPrompt } from '../src/chat/api';

const TID = '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e01';

function bridgeAnswering(answer: unknown, reject = false) {
  const invoke = vi.fn(async () => {
    if (reject) throw new Error('secret detail');
    return answer;
  });
  return { bridge: { channels: [], invoke } as unknown as MajarraBridge, invoke };
}

describe('readRunEvent', () => {
  it('accepts a run.event payload and returns its thread and event', () => {
    const r = readRunEvent({ threadId: TID, event: { type: 'text_delta', runId: 'r', seq: 0, text: 'a' } });
    expect(r).toEqual({ threadId: TID, event: { type: 'text_delta', runId: 'r', seq: 0, text: 'a' } });
  });

  it.each([
    ['not an object', 'x'],
    ['no thread', { event: { type: 'result', runId: 'r', seq: 0, status: 'completed' } }],
    ['negative seq', { threadId: TID, event: { type: 'text_delta', runId: 'r', seq: -1, text: '' } }],
    ['text that is not a string', { threadId: TID, event: { type: 'text_delta', runId: 'r', seq: 0, text: 1 } }],
    ['unknown type', { threadId: TID, event: { type: 'shell', runId: 'r', seq: 0 } }],
    ['error without a code', { threadId: TID, event: { type: 'error', runId: 'r', seq: 0 } }],
  ])('drops a malformed payload: %s', (_name, raw) => {
    expect(readRunEvent(raw)).toBeNull();
  });
});

describe('thread calls', () => {
  it('getThread returns the chat messages of a stored thread', async () => {
    const data = {
      id: TID,
      title: 'Plan',
      createdAt: '2026-12-10T10:00:00.000Z',
      updatedAt: '2026-12-10T10:00:00.000Z',
      messages: [
        { id: 'm1', threadId: TID, role: 'user', text: 'hello', createdAt: '2026-12-10T10:00:00.000Z' },
        { id: 'm2', threadId: TID, role: 'tool', text: '{}', createdAt: '2026-12-10T10:00:00.000Z' },
      ],
    };
    const { bridge, invoke } = bridgeAnswering({ ok: true, data });
    expect(await getThread(bridge, TID)).toEqual({
      ok: true,
      thread: { id: TID, title: 'Plan', messages: [{ id: 'm1', role: 'user', text: 'hello', at: '2026-12-10T10:00:00.000Z' }], hasMore: false },
    });
    expect(invoke).toHaveBeenCalledWith('thread.get', { threadId: TID });
  });

  it('getThread asks for one page and reads hasMore and stored tool rows (P1.5-F2)', async () => {
    const at = '2026-12-10T10:00:00.000Z';
    const tools = [
      { id: 'tr1', name: 'Bash', target: 'dir', status: 'done' },
      { id: 'tr2', name: 'Write', target: null, status: 'denied' },
      { id: 'tr3', name: 'Edit', target: 'a.ts', status: 'error' },
      { id: 'tr4', name: 'Read', target: 'b.ts', status: 'pending' },
    ];
    const data = {
      id: TID,
      title: 't',
      createdAt: at,
      updatedAt: at,
      hasMore: true,
      messages: [{ id: 'm2', threadId: TID, role: 'assistant', text: 'ok', createdAt: at, tools }],
    };
    const { bridge, invoke } = bridgeAnswering({ ok: true, data });
    const r = await getThread(bridge, TID, { limit: 100, before: 'm9' });
    expect(invoke).toHaveBeenCalledWith('thread.get', { threadId: TID, limit: 100, before: 'm9' });
    expect(r).toEqual({
      ok: true,
      thread: {
        id: TID,
        title: 't',
        hasMore: true,
        messages: [
          {
            id: 'm2',
            role: 'assistant',
            text: 'ok',
            at,
            tools: [
              { toolCallId: 'tr1', name: 'Bash', input: undefined, state: 'done', storedId: 'tr1', target: 'dir' },
              { toolCallId: 'tr2', name: 'Write', input: undefined, state: 'stopped', storedId: 'tr2', target: null, denied: true },
              { toolCallId: 'tr3', name: 'Edit', input: undefined, state: 'stopped', storedId: 'tr3', target: 'a.ts' },
              { toolCallId: 'tr4', name: 'Read', input: undefined, state: 'stopped', storedId: 'tr4', target: 'b.ts' },
            ],
          },
        ],
      },
    });
    const bad = { ...data, messages: [{ ...data.messages[0], tools: [{ id: 'x', name: 3 }] }] };
    expect(await getThread(bridgeAnswering({ ok: true, data: bad }).bridge, TID)).toEqual({ ok: false, code: 'BAD_RESPONSE' });
  });

  it('getThread knows a step that is still at work from one whose run is over, and a no from no answer', async () => {
    const step = async (row: Record<string, unknown>) => {
      const messages = [{ id: 'm2', role: 'assistant', text: 'ok', tools: [{ id: 'first', name: 'Read', target: null, status: 'pending', ...(row.live !== undefined && { live: { runId: 'r1', toolCallId: 'c0' } }) }, { id: 'tr1', name: 'Bash', target: 'dir', ...row }] }];
      const r = await getThread(bridgeAnswering({ ok: true, data: { id: TID, title: 't', messages } }).bridge, TID);
      return r.ok ? r.thread.messages[0]?.tools : r;
    };
    const live = { runId: 'r1', toolCallId: 'c1' };
    // The last live step is the one the run is on; what came before it is over.
    expect(await step({ status: 'pending', live })).toMatchObject([{ state: 'done' }, { state: 'running', live, storedId: 'tr1' }]);
    expect(await step({ status: 'approved', live })).toMatchObject([{ state: 'done' }, { state: 'running', live }]);
    expect(await step({ status: 'pending' })).toMatchObject([{ state: 'stopped' }, { state: 'stopped' }]);
    expect(await step({ status: 'denied', unanswered: true })).toMatchObject([{ state: 'stopped' }, { state: 'stopped', unanswered: true }]);
    expect(await step({ status: 'pending', live: { runId: 3 } })).toEqual({ ok: false, code: 'BAD_RESPONSE' });
  });

  it('getThread reads the code a failed newest run left, and drops one it does not know (run-error-messages)', async () => {
    const at = '2026-12-10T10:00:00.000Z';
    const base = { id: TID, title: 't', createdAt: at, updatedAt: at, messages: [] };
    const read = async (lastRunError: unknown) =>
      getThread(bridgeAnswering({ ok: true, data: { ...base, lastRunError } }).bridge, TID);
    expect(await read({ code: 'AUTH_REQUIRED', kept: false })).toEqual({
      ok: true,
      thread: { id: TID, title: 't', messages: [], hasMore: false, runError: { code: 'AUTH_REQUIRED', kept: false } },
    });
    expect(await read({ code: 'NETWORK', kept: true })).toMatchObject({ thread: { runError: { code: 'NETWORK', kept: true } } });
    for (const code of ['TEAM_LIMIT', 'TEAM_REFUSED', ...Object.keys(RUN_ERROR_COPY)] as EngineErrorCode[]) {
      expect(await read({ code, kept: false }), code).toMatchObject({ thread: { runError: { code } } });
      expect(en[RUN_ERROR_COPY[code]], code).toBeTruthy();
    }
    // Off-shape: no note rather than a wrong one; the chat still opens.
    for (const odd of [{ code: 'OAuth token has expired' }, { code: 'NETWORK' }, 'AUTH_REQUIRED', null]) {
      const r = await read(odd);
      expect(r.ok).toBe(true);
      expect(r.ok && r.thread.runError).toBeUndefined();
    }
  });

  it('getToolDetail returns the input text once main has it, and a code otherwise (P1.5-F2)', async () => {
    const { bridge, invoke } = bridgeAnswering({ ok: true, data: { id: 'tr1', name: 'Bash', status: 'done', input: '{}' } });
    expect(await getToolDetail(bridge, 'tr1')).toEqual({ ok: true, input: '{}' });
    expect(invoke).toHaveBeenCalledWith('tool.get', { toolRunId: 'tr1' });
    expect(await getToolDetail(bridgeAnswering({ ok: true, data: null }).bridge, 'tr1')).toEqual({ ok: false, code: 'NOT_FOUND' });
    expect(await getToolDetail(bridgeAnswering({ ok: true, data: { id: 'tr1' } }).bridge, 'tr1')).toEqual({
      ok: false,
      code: 'BAD_RESPONSE',
    });
    expect(await getToolDetail(bridgeAnswering(null, true).bridge, 'tr1')).toEqual({ ok: false, code: 'UNAVAILABLE' });
  });

  it('getThread reports a missing thread, a main error, a broken answer and a rejected call by code only', async () => {
    expect(await getThread(bridgeAnswering({ ok: true, data: null }).bridge, TID)).toEqual({
      ok: false,
      code: 'NOT_FOUND',
    });
    expect(await getThread(bridgeAnswering({ ok: false, error: { code: 'INTERNAL' } }).bridge, TID)).toEqual({
      ok: false,
      code: 'INTERNAL',
    });
    expect(await getThread(bridgeAnswering({ ok: true, data: { id: TID } }).bridge, TID)).toEqual({
      ok: false,
      code: 'BAD_RESPONSE',
    });
    expect(await getThread(bridgeAnswering(null, true).bridge, TID)).toEqual({ ok: false, code: 'UNAVAILABLE' });
  });

  it('createThread titles the thread with the start of the prompt', async () => {
    const data = { id: TID, title: 'x', createdAt: 'a', updatedAt: 'a' };
    const { bridge, invoke } = bridgeAnswering({ ok: true, data });
    const words = `  ${'b'.repeat(300)}\n\nline`;
    expect(await createThread(bridge, words)).toEqual({ ok: true, threadId: TID });
    // Main reads the words the title leaves out as well.
    expect(invoke).toHaveBeenLastCalledWith('thread.create', { title: 'b'.repeat(60), words });
    await createThread(bridge, 'Short');
    expect(invoke).toHaveBeenLastCalledWith('thread.create', { title: 'Short' });
  });

  it('sendPrompt passes BUSY through so the view can explain it', async () => {
    expect(await sendPrompt(bridgeAnswering({ ok: false, error: { code: 'BUSY' } }).bridge, TID, 'hello')).toEqual({
      ok: false,
      code: 'BUSY',
    });
    // P7-B1: the stored prompt's id comes back, so it can be edited from here.
    expect(await sendPrompt(bridgeAnswering({ ok: true, data: { id: 'm' } }).bridge, TID, 'hello')).toEqual({
      ok: true,
      messageId: 'm',
    });
    expect(await sendPrompt(bridgeAnswering({ ok: true, data: null }).bridge, TID, 'hello')).toEqual({ ok: true });
  });

  it('forkThread answers the new chat and the stored prompt, and refuses a broken answer (P7-B1)', async () => {
    const good = bridgeAnswering({ ok: true, data: { thread: { id: 'n', title: 'Plan' }, message: { id: 'p' } } });
    expect(await forkThread(good.bridge, TID, 'old', 'edited')).toEqual({ ok: true, threadId: 'n', title: 'Plan', messageId: 'p' });
    expect(good.invoke).toHaveBeenCalledWith('thread.fork', { threadId: TID, messageId: 'old', text: 'edited' });
    expect(await forkThread(bridgeAnswering({ ok: true, data: { thread: { id: 'n' } } }).bridge, TID, 'old', 'x')).toEqual({
      ok: false,
      code: 'BAD_RESPONSE',
    });
    expect(await forkThread(bridgeAnswering({ ok: false, error: { code: 'NOT_FOUND' } }).bridge, TID, 'old', 'x')).toEqual({
      ok: false,
      code: 'NOT_FOUND',
    });
  });
});
