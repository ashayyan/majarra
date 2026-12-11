import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { TOOL_INPUT_TEXT_MAX } from '@majarra/shared';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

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
