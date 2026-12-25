/**
 * P7-B1 event-sourced runs: every write a run makes is appended to `run_event`, and replaying a
 * chat's events rebuilds exactly what the chat shows. A fork from event N keeps events 1..N.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { RunEventPayload } from '@majarra/shared';
import { FakeEngine } from '../../src/engines/fake-engine.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { BotStore, RoomStore, RunEventLog, ThreadForkError, ThreadNotFoundError, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

function fixedClock(start = Date.UTC(2026, 11, 12, 9, 0, 0)) {
  let t = start;
  return () => new Date((t += 1_000));
}

let db: DatabaseSync;
let threads: ThreadStore;
let log: RunEventLog;
let pushed: RunEventPayload[];
let threadId: string;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  const clock = fixedClock();
  threads = new ThreadStore(db, { now: clock });
  log = new RunEventLog(db, { now: clock });
  pushed = [];
  threadId = threads.create({ title: 'Log' }).id;
});
afterEach(() => db.close());

const make = (): Orchestrator =>
  new Orchestrator({ db, threads, engine: new FakeEngine(), now: fixedClock(Date.UTC(2026, 11, 12, 10, 0, 0)), onEvent: (p) => pushed.push(p) });

const runRows = (id: string): { id: string; status: string }[] =>
  db.prepare('SELECT id, status FROM run WHERE thread_id = ? ORDER BY started_at, rowid').all(id) as { id: string; status: string }[];

/** Replay equals live state: the messages the chat shows (tools included) and every run's status. */
function expectReplayEqualsLive(id: string): void {
  const replay = log.replay(id);
  expect(replay.messages).toEqual(threads.get(id)?.messages);
  expect(replay.runs).toEqual(runRows(id));
}

async function waitFor(check: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !check(); i += 1) await new Promise((r) => setTimeout(r, 5));
  expect(check()).toBe(true);
}
const approvalOf = (runId: string): string => {
  const ev = pushed.find((p) => p.event.runId === runId && p.event.type === 'approval_request');
  if (ev?.event.type !== 'approval_request') throw new Error('no approval');
  return ev.event.approvalId;
};

describe('run event log: replay equals live state', () => {
  it('a normal run', async () => {
    await expect(make().send({ threadId, text: 'plain' }).done).resolves.toBe('done');
    expectReplayEqualsLive(threadId);
    expect(log.events(threadId).map((e) => e.kind)).toEqual(['message', 'run_start', 'message', 'text', 'usage', 'run_status']);
  });

  it('a tool-using run, with an approval the person gives', async () => {
    const orch = make();
    await expect(orch.send({ threadId, text: 'tool_call' }).done).resolves.toBe('done');
    const started = orch.send({ threadId, text: 'approval' });
    await waitFor(() => pushed.some((p) => p.event.type === 'approval_request'));
    // While it waits, the log holds what a restart would read. Which run is on the step now is not stored: it is all the live chat adds.
    const { messages } = log.replay(threadId);
    expect(messages).toEqual(new ThreadStore(db).get(threadId)?.messages);
    const live = { runId: started.runId, toolCallId: 'tc-shell' };
    expect(threads.get(threadId)?.messages).toEqual(messages.map((m) => (m.tools?.some((t) => t.name === 'shell') ? { ...m, tools: m.tools.map((t) => (t.name === 'shell' ? { ...t, live } : t)) } : m)));
    expect(log.replay(threadId).runs).toEqual(runRows(threadId));
    await orch.decide(approvalOf(started.runId), 'approve');
    await expect(started.done).resolves.toBe('done');
    expectReplayEqualsLive(threadId);
    const shown = threads.get(threadId)?.messages.flatMap((m) => m.tools ?? []);
    expect(shown?.map((t) => [t.name, t.status])).toEqual([
      ['list_files', 'pending'],
      ['shell', 'done'],
    ]);
    const kinds = log.events(threadId).map((e) => e.kind);
    expect(kinds).toContain('tool_call');
    expect(kinds).toContain('approval_request');
    expect(kinds).toContain('tool_status');
  });

  it('a denied tool', async () => {
    const orch = make();
    const started = orch.send({ threadId, text: 'approval' });
    await waitFor(() => pushed.some((p) => p.event.type === 'approval_request'));
    await orch.decide(approvalOf(started.runId), 'deny');
    await started.done;
    expectReplayEqualsLive(threadId);
  });

  it('a cancelled run keeps the words written before the stop', async () => {
    const orch = make();
    const started = orch.send({ threadId, text: 'slow' });
    await waitFor(() => pushed.some((p) => p.event.type === 'text_delta'));
    orch.cancel(started.runId);
    await expect(started.done).resolves.toBe('cancelled');
    expectReplayEqualsLive(threadId);
    expect(log.replay(threadId).runs).toEqual([{ id: started.runId, status: 'cancelled' }]);
  });

  it('a failed run, then a good one', async () => {
    const orch = make();
    await expect(orch.send({ threadId, text: 'error' }).done).resolves.toBe('error');
    await expect(orch.send({ threadId, text: 'plain' }).done).resolves.toBe('done');
    expectReplayEqualsLive(threadId);
    expect(log.replay(threadId).runs.map((r) => r.status)).toEqual(['error', 'done']);
  });

  it('keeps no error text: an engine message may quote stderr', async () => {
    await make().send({ threadId, text: 'error' }).done;
    const raw = (db.prepare('SELECT payload FROM run_event').all() as { payload: string }[]).map((r) => r.payload).join('\n');
    expect(raw).not.toContain('Fake rate limit');
    expect(raw).toContain('RATE_LIMITED');
  });

  it('keeps tool inputs as redacted as the stored tool row, and no secret from an error', async () => {
    const secret = 'sk-ant-api03-' + 'a'.repeat(40);
    const engine = new FakeEngine({
      scripts: {
        leak: [
          { kind: 'emit', event: { type: 'tool_call', toolCallId: 'tc', name: 'shell', input: { command: `curl -H "x-api-key: ${secret}"` } } },
          { kind: 'emit', event: { type: 'error', code: 'UNKNOWN', message: `failed with ${secret}`, retryable: false } },
        ],
      },
    });
    const orch = new Orchestrator({ db, threads, engine, onEvent: (p) => pushed.push(p) });
    await expect(orch.send({ threadId, text: 'leak' }).done).resolves.toBe('error');
    const raw = (db.prepare('SELECT payload FROM run_event').all() as { payload: string }[]).map((r) => r.payload).join('\n');
    expect(raw).toContain('shell');
    expect(raw).not.toContain(secret);
    expectReplayEqualsLive(threadId);
  });

  it('a run that is still going replays as going', async () => {
    const orch = make();
    const started = orch.send({ threadId, text: 'slow' });
    await waitFor(() => pushed.some((p) => p.event.type === 'text_delta'));
    expectReplayEqualsLive(threadId);
    orch.cancel(started.runId);
    await started.done;
  });

  it('replay up to event N gives the chat as it was then', async () => {
    const orch = make();
    await orch.send({ threadId, text: 'plain' }).done;
    const n = log.events(threadId).length;
    await orch.send({ threadId, text: 'plain' }).done;
    const before = log.replay(threadId, n);
    expect(before.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(before.runs).toHaveLength(1);
  });
});

describe('run event log: fork from event N', () => {
  async function twoTurns(): Promise<void> {
    const orch = make();
    await orch.send({ threadId, text: 'tool_call' }).done;
    await orch.send({ threadId, text: 'plain' }).done;
  }

  it('keeps events 1..N, in order, and nothing after', async () => {
    await twoTurns();
    const source = log.events(threadId);
    const n = source.findIndex((e) => e.kind === 'run_status') + 1;
    const fork = log.forkAt({ threadId, seq: n });
    const kept = log.events(fork.id);
    expect(kept.map((e) => e.seq)).toEqual(source.slice(0, n).map((e) => e.seq));
    expect(kept.map((e) => e.kind)).toEqual(source.slice(0, n).map((e) => e.kind));
    // The person's words and the reply's words are the same; ids are the copy's own.
    const words = (id: string, upTo?: number) => log.replay(id, upTo).messages.map((m) => [m.role, m.text, m.createdAt]);
    expect(words(fork.id)).toEqual(words(threadId, n));
    expect(log.replay(fork.id).messages.map((m) => m.id)).not.toContain(log.replay(threadId).messages[0]?.id);
    // The copied run events are kept as a record only: the copy has words, no runs or tools.
    expect(kept.filter((e) => e.kind !== 'message' && e.kind !== 'text').every((e) => e.copied)).toBe(true);
    expectReplayEqualsLive(fork.id);
    expect(log.replay(fork.id).runs).toEqual([]);
  });

  it('cut in the middle of a reply keeps the words written up to N', async () => {
    const orch = make();
    await orch.send({ threadId, text: 'plain' }).done;
    const source = log.events(threadId);
    const firstText = source.findIndex((e) => e.kind === 'message' && e.runId !== null) + 1;
    const fork = log.forkAt({ threadId, seq: firstText });
    const reply = log.replay(fork.id).messages.at(-1);
    expect(reply?.role).toBe('assistant');
    expect(reply?.text).toBe(log.replay(threadId, firstText).messages.at(-1)?.text);
    expect(reply?.text).not.toBe(log.replay(threadId).messages.at(-1)?.text);
    expectReplayEqualsLive(fork.id);
  });

  it('leaves the source as it was, and the copy runs on its own', async () => {
    await twoTurns();
    const before = log.events(threadId);
    const fork = log.forkAt({ threadId, seq: 2 });
    expect(log.events(threadId)).toEqual(before);
    await expect(make().send({ threadId: fork.id, text: 'plain' }).done).resolves.toBe('done');
    expectReplayEqualsLive(fork.id);
    expect(log.events(fork.id).slice(0, 2).map((e) => e.kind)).toEqual(['message', 'run_start']);
  });

  it('keeps the chat bot and the outside-content mark', async () => {
    const bot = new BotStore(db).create({ name: 'Writer', avatar: 'sky' });
    const id = threads.create({ title: 'Bot', botId: bot.id }).id;
    threads.send({ threadId: id, text: 'read', untrusted: true });
    const fork = log.forkAt({ threadId: id, seq: 1 });
    expect(fork.botId).toBe(bot.id);
    expect((db.prepare('SELECT untrusted_at FROM thread WHERE id = ?').get(fork.id) as { untrusted_at: string | null }).untrusted_at).not.toBeNull();
  });

  it('refuses an event the chat does not have, a room, and an unknown chat', async () => {
    await make().send({ threadId, text: 'plain' }).done;
    const n = log.events(threadId).length;
    expect(() => log.forkAt({ threadId, seq: 0 })).toThrow(ThreadForkError);
    expect(() => log.forkAt({ threadId, seq: n + 1 })).toThrow(ThreadForkError);
    expect(() => log.forkAt({ threadId: crypto.randomUUID(), seq: 1 })).toThrow(ThreadNotFoundError);
    const lead = new BotStore(db).create({ name: 'Lead', avatar: 'sky' }).id;
    const room = new RoomStore(db).create({ name: 'R', memberIds: [lead], leadBotId: lead });
    const inRoom = threads.create({ title: 'r', roomId: room.id });
    threads.send({ threadId: inRoom.id, text: 'hello' });
    expect(() => log.forkAt({ threadId: inRoom.id, seq: 1 })).toThrow(ThreadForkError);
  });

  it('edit from here: the copy it makes replays to what it shows', async () => {
    await twoTurns();
    const second = threads.get(threadId)?.messages.filter((m) => m.role === 'user')[1];
    const copy = threads.fork({ threadId, beforeMessageId: second?.id ?? '' });
    expectReplayEqualsLive(copy.id);
  });
});
