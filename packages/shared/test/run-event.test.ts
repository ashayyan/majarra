import { describe, expect, it } from 'vitest';
import { IPC_PUSH_CHANNEL_NAMES, RUN_EVENT_CHANNEL, isIpcPushChannelName } from '../src/channels.js';
import { parseEngineEvent } from '../src/engine.js';
import { parseRunEventPayload, runEventPayloadSchema } from '../src/run-event.js';

const THREAD_ID = '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60';
const delta = { type: 'text_delta', runId: 'r1', seq: 0, text: 'Hello' } as const;

describe('push channels', () => {
  it('lists exactly the channels main pushes on, frozen', () => {
    expect(RUN_EVENT_CHANNEL).toBe('run.event');
    expect([...IPC_PUSH_CHANNEL_NAMES]).toEqual(['run.event', 'thread.updated', 'usage.updated', 'routine.fired', 'audit.appended', 'job.updated', 'askBar.draft', 'deepLink.open', 'updates.changed', 'board.changed', 'files.changed', 'team.updated', 'thread.changed', 'side.event', 'run.toolOutput']);
    expect(Object.isFrozen(IPC_PUSH_CHANNEL_NAMES)).toBe(true);
  });

  it('recognises only listed push names', () => {
    expect(isIpcPushChannelName('run.event')).toBe(true);
    expect(isIpcPushChannelName('thread.updated')).toBe(true);
    for (const v of ['thread.send', 'run.cancel', '__proto__', '', 1, null]) {
      expect(isIpcPushChannelName(v)).toBe(false);
    }
  });
});

describe('run.event payload', () => {
  it('accepts a thread id plus one engine event', () => {
    expect(parseRunEventPayload({ threadId: THREAD_ID, event: delta })).toEqual({
      ok: true,
      payload: { threadId: THREAD_ID, event: delta },
    });
  });

  it('accepts word that a run started, which no engine says', () => {
    const payload = { threadId: THREAD_ID, event: { type: 'run_started', runId: 'r1', seq: 0 }, botId: 'b1' };
    expect(parseRunEventPayload(payload)).toEqual({ ok: true, payload });
    expect(parseEngineEvent(payload.event).ok).toBe(false);
  });

  it('accepts a step that was refused with no card, and the Never rule that did it', () => {
    const refused = { type: 'tool_refused', runId: 'r1', seq: 3, toolCallId: 'tc-1' };
    for (const event of [refused, { ...refused, never: { ruleId: THREAD_ID } }, { ...refused, never: { ruleId: null } }]) {
      expect(parseRunEventPayload({ threadId: THREAD_ID, event })).toEqual({ ok: true, payload: { threadId: THREAD_ID, event } });
    }
    expect(parseEngineEvent(refused).ok).toBe(false);
    expect(parseRunEventPayload({ threadId: THREAD_ID, event: { ...refused, never: { ruleId: 'git push' } } }).ok).toBe(false);
  });

  it.each([
    ['extra key', { threadId: THREAD_ID, event: delta, token: 'x' }],
    ['thread id is not a uuid', { threadId: 'nope', event: delta }],
    ['unknown event type', { threadId: THREAD_ID, event: { ...delta, type: 'shell' } }],
    ['event with extra key', { threadId: THREAD_ID, event: { ...delta, raw: '{}' } }],
    ['missing event', { threadId: THREAD_ID }],
    ['not an object', 'run.event'],
  ])('rejects %s without echoing the input', (_name, value) => {
    const r = parseRunEventPayload(value);
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain('Hello');
  });

  it('is a strict zod schema', () => {
    expect(runEventPayloadSchema.safeParse({ threadId: THREAD_ID, event: delta, x: 1 }).success).toBe(false);
  });
});
