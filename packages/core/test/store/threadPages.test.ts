import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { TOOL_INPUT_TEXT_MAX } from '@majarra/shared';
import { ThreadNotFoundError, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

// P1.5-F2: thread.get hands the chat view one bounded page of history at a time, and a stored
// reply lists its tool calls (name, target, status) without their input; tool.get has that.

/** The value, or a failed test when it is missing. */
function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('missing');
  return value;
}

let db: DatabaseSync;
let store: ThreadStore;
let clock: number;
const stamp = () => new Date((clock += 1_000)).toISOString();

beforeEach(() => {
  clock = Date.UTC(2026, 11, 10, 9, 0, 0);
  db = openDatabase(':memory:');
  runMigrations(db);
  store = new ThreadStore(db, { now: () => new Date((clock += 1_000)) });
});
afterEach(() => db.close());

function thread(count: number): { id: string; texts: string[] } {
  const t = store.create({ title: 't' });
  const texts: string[] = [];
  for (let i = 0; i < count; i++) {
    texts.push(`m${i}`);
    store.send({ threadId: t.id, text: `m${i}` });
  }
  return { id: t.id, texts };
}

/** One finished run with an assistant reply and its tool calls, as the orchestrator stores it. */
function reply(threadId: string, text: string, tools: { name: string; input: unknown; status: string }[]) {
  const runId = randomUUID();
  db.prepare(
    "INSERT INTO run (id, thread_id, bot_id, engine, model, status, started_at) VALUES (?, ?, NULL, 'fake', NULL, 'done', ?)",
  ).run(runId, threadId, stamp());
  const ids: string[] = [];
  for (const tool of tools) {
    const id = randomUUID();
    ids.push(id);
    const at = stamp();
    db.prepare(
      'INSERT INTO tool_run (id, run_id, tool, input_json, risk_class, status, created_at, updated_at) VALUES (?, ?, ?, ?, NULL, ?, ?, ?)',
    ).run(id, runId, tool.name, tool.input === undefined ? null : JSON.stringify(tool.input), tool.status, at, at);
  }
  const messageId = randomUUID();
  db.prepare(
    "INSERT INTO message (id, thread_id, run_id, bot_id, role, text, created_at) VALUES (?, ?, ?, NULL, 'assistant', ?, ?)",
  ).run(messageId, threadId, runId, text, stamp());
  return { runId, messageId, toolIds: ids };
}

describe('ThreadStore.get pages', () => {
  it('returns the whole thread and hasMore false without a page size', () => {
    const t = thread(5);
    const detail = store.get(t.id);
    expect(detail?.messages.map((m) => m.text)).toEqual(t.texts);
    expect(detail?.hasMore).toBe(false);
  });

  it('returns the newest page, oldest first, and says older ones exist', () => {
    const t = thread(250);
    const page = store.get(t.id, { limit: 100 });
    expect(page?.messages.map((m) => m.text)).toEqual(t.texts.slice(150));
    expect(page?.hasMore).toBe(true);
  });

  it('walks back with the cursor until the start of the thread', () => {
    const t = thread(250);
    const seen: string[] = [];
    let page = store.get(t.id, { limit: 100 });
    let pages = 1;
    while (page?.hasMore) {
      seen.unshift(...page.messages.map((m) => m.text));
      page = store.get(t.id, { limit: 100, before: must(page.messages[0]).id });
      pages++;
    }
    seen.unshift(...(page?.messages.map((m) => m.text) ?? []));
    expect(pages).toBe(3);
    expect(seen).toEqual(t.texts);
  });

  it('keeps the order of messages that share a timestamp across a page edge', () => {
    const t = store.create({ title: 't' });
    const same = new ThreadStore(db, { now: () => new Date(Date.UTC(2026, 11, 10)) });
    for (let i = 0; i < 6; i++) same.send({ threadId: t.id, text: `s${i}` });
    const last = store.get(t.id, { limit: 4 });
    expect(last?.messages.map((m) => m.text)).toEqual(['s2', 's3', 's4', 's5']);
    const first = store.get(t.id, { limit: 4, before: must(must(last).messages[0]).id });
    expect(first?.messages.map((m) => m.text)).toEqual(['s0', 's1']);
    expect(first?.hasMore).toBe(false);
  });

  it('answers an empty page for a cursor from another thread', () => {
    const a = thread(3);
    const b = thread(3);
    const other = must(must(store.get(b.id)).messages[0]).id;
    expect(store.get(a.id, { limit: 10, before: other })).toMatchObject({ messages: [], hasMore: false });
  });

  it('opens on the page that holds one message, with about as many before it as after it', () => {
    const t = thread(50);
    const all = must(store.get(t.id)).messages;
    const open = (i: number) => {
      const page = must(store.get(t.id, { limit: 10, around: must(all[i]).id }));
      return { texts: page.messages.map((m) => m.text), hasMore: page.hasMore, newer: page.newer };
    };
    expect(open(20)).toEqual({ texts: t.texts.slice(16, 26), hasMore: true, newer: true });
    // Near an end the page is still full, and `newer` is absent on the newest page.
    expect(open(1)).toEqual({ texts: t.texts.slice(0, 10), hasMore: false, newer: true });
    expect(open(48)).toEqual({ texts: t.texts.slice(40), hasMore: true, newer: undefined });
    expect(must(store.get(t.id, { limit: 1, around: must(all[7]).id })).messages.map((m) => m.text)).toEqual(['m7']);
    const short = thread(3);
    expect(store.get(short.id, { limit: 10, around: must(must(store.get(short.id)).messages[1]).id })).toMatchObject({ messages: [{}, {}, {}], hasMore: false });
  });

  it('a message of another chat, or none, is not found', () => {
    const [a, b] = [thread(3), thread(3)];
    const other = must(must(store.get(b.id)).messages[0]).id;
    expect(() => store.get(a.id, { limit: 10, around: other })).toThrow(ThreadNotFoundError);
    expect(() => store.get(a.id, { limit: 10, around: randomUUID() })).toThrow(ThreadNotFoundError);
  });

  it('says how the newest run ended only on a page that shows the newest messages', () => {
    const t = thread(20);
    db.prepare("INSERT INTO run (id, thread_id, engine, status, error_code, started_at, ended_at) VALUES ('bad', ?, 'claude', 'error', 'crash', ?, ?)").run(t.id, stamp(), stamp());
    const all = must(store.get(t.id)).messages;
    expect(store.get(t.id, { limit: 4, around: must(all[5]).id })).not.toHaveProperty('lastRunError');
    expect(store.get(t.id, { limit: 4, around: must(all[19]).id })).toHaveProperty('lastRunError');
  });

  it('lists a reply’s tool calls with target and status, never the input', () => {
    const t = thread(1);
    const { toolIds } = reply(t.id, 'done it', [
      { name: 'Bash', input: { command: 'pnpm test\n--watch', secret: 'not here' }, status: 'done' },
      { name: 'Write', input: { file_path: 'a.txt' }, status: 'denied' },
      { name: 'Odd', input: undefined, status: 'error' },
    ]);
    const detail = store.get(t.id, { limit: 10 });
    const last = must(must(detail).messages.at(-1));
    expect(last.tools).toEqual([
      { id: toolIds[0], name: 'Bash', target: 'pnpm test', status: 'done' },
      { id: toolIds[1], name: 'Write', target: 'a.txt', status: 'denied' },
      { id: toolIds[2], name: 'Odd', target: null, status: 'error' },
    ]);
    expect(JSON.stringify(detail)).not.toContain('not here');
    expect(must(detail).messages[0]).not.toHaveProperty('tools');
  });
});

describe('ThreadStore.toolDetail', () => {
  it('returns a stored tool call’s full input as pretty JSON', () => {
    const t = thread(0);
    const { toolIds } = reply(t.id, 'x', [{ name: 'Bash', input: { command: 'dir' }, status: 'done' }]);
    expect(store.toolDetail(must(toolIds[0]))).toEqual({
      id: toolIds[0],
      name: 'Bash',
      status: 'done',
      input: '{\n  "command": "dir"\n}',
    });
  });

  it('caps a huge input and answers empty text for a call stored without one', () => {
    const t = thread(0);
    const { toolIds } = reply(t.id, 'x', [
      { name: 'Write', input: { content: 'z'.repeat(TOOL_INPUT_TEXT_MAX * 2) }, status: 'done' },
      { name: 'shell', input: undefined, status: 'pending' },
    ]);
    expect(store.toolDetail(must(toolIds[0]))?.input).toHaveLength(TOOL_INPUT_TEXT_MAX + 1);
    expect(store.toolDetail(must(toolIds[1]))?.input).toBe('');
  });

  it('returns null for an unknown id', () => {
    expect(store.toolDetail(randomUUID())).toBeNull();
  });
});

// A chat whose newest run failed says so again when it is opened (run-error-messages): the code
// from the run row only, never the engine's words, and whether that run left text behind.
describe('thread.get: the newest run failed', () => {
  function run(threadId: string, status: string, errorCode: string | null, text?: string): string {
    const runId = randomUUID();
    db.prepare(
      "INSERT INTO run (id, thread_id, bot_id, engine, model, status, error_code, started_at) VALUES (?, ?, NULL, 'fake', NULL, ?, ?, ?)",
    ).run(runId, threadId, status, errorCode, stamp());
    if (text !== undefined) {
      db.prepare(
        "INSERT INTO message (id, thread_id, run_id, bot_id, role, text, created_at) VALUES (?, ?, ?, NULL, 'assistant', ?, ?)",
      ).run(randomUUID(), threadId, runId, text, stamp());
    }
    return runId;
  }

  it('gives the code of a failed newest run, whole thread and newest page alike', () => {
    const { id } = thread(1);
    run(id, 'error', 'AUTH_REQUIRED');
    expect(must(store.get(id)).lastRunError).toEqual({ code: 'AUTH_REQUIRED', kept: false });
    expect(must(store.get(id, { limit: 10 })).lastRunError).toEqual({ code: 'AUTH_REQUIRED', kept: false });
  });

  it('says the failed run kept the text it wrote before it stopped', () => {
    const { id } = thread(1);
    run(id, 'error', 'NETWORK', 'half a reply');
    expect(must(store.get(id)).lastRunError).toEqual({ code: 'NETWORK', kept: true });
  });

  it('says nothing when the newest run did not fail, or there is no run', () => {
    const { id } = thread(1);
    expect(must(store.get(id)).lastRunError).toBeUndefined();
    run(id, 'error', 'RATE_LIMITED');
    run(id, 'done', null, 'ok');
    expect(must(store.get(id)).lastRunError).toBeUndefined();
    const other = thread(1);
    run(other.id, 'running', null);
    expect(must(store.get(other.id)).lastRunError).toBeUndefined();
  });

  it('reads an unknown or missing code as UNKNOWN, and leaves it off older pages', () => {
    const { id } = thread(3);
    run(id, 'error', 'SOMETHING_NEW');
    expect(must(store.get(id)).lastRunError).toEqual({ code: 'UNKNOWN', kept: false });
    const first = must(store.get(id, { limit: 1 }));
    const before = must(first.messages[0]).id;
    expect(must(store.get(id, { limit: 1, before })).lastRunError).toBeUndefined();
  });
});
