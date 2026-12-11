/**
 * P2-B4 end to end on the recorded fake CLI: memory facts and the context block go into the
 * first message of a new process only (cache-stable, ADR 0001), never into later turns.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { ContextBudgeter } from '../../src/context/context-budgeter.js';
import { MemoryStore } from '../../src/memory/memory-store.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { closeReplayAdapters, replayAdapter } from '../claude/replay.js';

let db: DatabaseSync;
let threads: ThreadStore;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
});
afterEach(async () => {
  await closeReplayAdapters();
  db.close();
});

interface Echo {
  turn: number;
  input: string;
}

/** What the fake CLI received for the thread's newest run. */
const lastEcho = (threadId: string): Echo => {
  const row = db
    .prepare("SELECT text FROM message WHERE thread_id = ? AND role = 'assistant' ORDER BY rowid DESC LIMIT 1")
    .get(threadId) as { text: string };
  return JSON.parse(row.text.slice('ECHO'.length)) as Echo;
};

describe('Orchestrator + ContextBudgeter (P2-B4)', () => {
  it('memory facts appear once, in the first message of the process, not in later turns', async () => {
    const memory = new MemoryStore(db);
    memory.add({ scope: 'user', text: 'The user ships with Docker on Hetzner' });
    const engine = replayAdapter();
    const orch = new Orchestrator({
      db,
      threads,
      engine,
      onEvent: () => undefined,
      context: new ContextBudgeter({ db, memory }),
    });
    const threadId = threads.create({ title: 't' }).id;

    expect(await orch.send({ threadId, text: 'echo docker deploy' }).done).toBe('done');
    const first = lastEcho(threadId);
    expect(first.turn).toBe(1);
    expect(first.input.startsWith('<known_facts>')).toBe(true);
    expect(first.input.match(/ships with Docker on Hetzner/g)).toHaveLength(1);
    expect(first.input.endsWith('echo docker deploy')).toBe(true);

    expect(await orch.send({ threadId, text: 'echo docker again' }).done).toBe('done');
    const second = lastEcho(threadId);
    expect(second.turn).toBe(2);
    expect(second.input).toBe('echo docker again');

    // A new process (here: after the kill switch) is rebuilt: facts and history once more.
    await engine.closeAll();
    expect(await orch.send({ threadId, text: 'echo docker third' }).done).toBe('done');
    const third = lastEcho(threadId);
    expect(third.turn).toBe(1);
    expect(third.input).toContain('ships with Docker on Hetzner');
    expect(third.input).toContain('<conversation_so_far>');
    expect(third.input).toContain('echo docker again');
    expect(third.input.endsWith('echo docker third')).toBe(true);
  });

  it('without a budgeter the first message is unchanged (no facts)', async () => {
    new MemoryStore(db).add({ scope: 'user', text: 'The user ships with Docker on Hetzner' });
    const orch = new Orchestrator({ db, threads, engine: replayAdapter(), onEvent: () => undefined });
    const threadId = threads.create({ title: 't' }).id;
    await orch.send({ threadId, text: 'echo docker' }).done;
    expect(lastEcho(threadId).input).toBe('echo docker');
  });
});
