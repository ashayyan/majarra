/** The person's own search over all their chats, beside the bots' search, which keeps its limits. */
import type { DatabaseSync } from 'node:sqlite';
import { chatHitSchema } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SessionSearch } from '../../src/memory/session-search.js';
import { BotStore, RoomStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

let db: DatabaseSync;
let threads: ThreadStore;
let search: SessionSearch;
let tick: number;
let botId: string;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  tick = Date.UTC(2026, 11, 1);
  threads = new ThreadStore(db, { now: () => new Date((tick += 1000)) });
  search = new SessionSearch(db);
  botId = new BotStore(db).create({ name: 'Noor', avatar: 'sky' }).id;
});
afterEach(() => db.close());

const chat = (title: string, ...said: string[]): string => {
  const { id } = threads.create({ title });
  for (const text of said) threads.send({ threadId: id, text });
  return id;
};
const find = (query: string, over: { archived?: boolean; limit?: number } = {}) => search.searchAll({ query, archived: over.archived ?? false, limit: over.limit ?? 20 });
const found = (query: string, over: { archived?: boolean } = {}): string[] => find(query, over).map((h) => h.title);

describe('SessionSearch.searchAll', () => {
  it("finds a word in a room, a helper's chat and a chat that read outside content; a bot's search still does not", () => {
    const room = threads.create({ title: 'Room', roomId: new RoomStore(db).create({ name: 'R', memberIds: [botId] }).id }).id;
    const top = threads.create({ title: 'Top', botId }).id;
    const helper = threads.create({ title: 'Helper' }).id;
    db.prepare("INSERT INTO delegate_task (id, parent_thread_id, child_thread_id, title, status, created_at, updated_at) VALUES ('d', ?, ?, 'x', 'done', 'x', 'x')").run(top, helper);
    const outside = threads.create({ title: 'Outside', botId }).id;
    for (const id of [room, helper, outside]) threads.send({ threadId: id, text: 'The lantern is lit' });
    threads.markUntrusted(outside);
    expect([...found('lantern')].sort()).toEqual(['Helper', 'Outside', 'Room']);
    expect(search.search('lantern', { botId })).toEqual([]);
  });

  it('puts titles first, one hit a chat, then at most three messages of one chat', () => {
    const named = chat('Lantern budget', 'lantern one', 'lantern two', 'lantern three', 'lantern four');
    const other = chat('Other', 'a lantern');
    const hits = find('lantern');
    expect(hits[0]).toMatchObject({ threadId: named, messageId: null, role: null, snippet: 'Lantern budget' });
    expect(hits.slice(1).every((h) => h.messageId !== null && h.role === 'user')).toBe(true);
    expect(hits.filter((h) => h.threadId === named && h.messageId !== null)).toHaveLength(3);
    expect(hits.filter((h) => h.threadId === other)).toHaveLength(1);
    expect(find('lantern', { limit: 2 })).toHaveLength(2);
    expect(find('lantern', { limit: 1 })).toEqual([hits[0]]);
    for (const hit of hits) expect(() => chatHitSchema.parse(hit)).not.toThrow();
  });

  it('shows archived chats only when asked, deleted ones never', () => {
    const kept = chat('Kept lantern', 'lantern');
    const gone = chat('Gone lantern', 'lantern');
    threads.archive(kept, true);
    threads.markDeleted(gone, { forgetFacts: false });
    expect(find('lantern')).toEqual([]);
    expect(find('lantern', { archived: true }).map((h) => [h.threadId, h.archived])).toEqual([
      [kept, true],
      [kept, true],
    ]);
  });

  it('takes a half-typed last word, wants every word, and reads search signs as plain words', () => {
    chat('A', 'The lighthouse opens near noon');
    chat('B', 'The lighthouse is closed');
    expect([...found('lighth')].sort()).toEqual(['A', 'B']);
    expect(found('lighthouse op')).toEqual(['A']);
    expect(found('lighth opens')).toEqual([]);
    for (const query of ['"lighthouse opens', 'lighthouse* opens', 'NEAR(lighthouse opens)', 'search_text:lighthouse', 'lighthouse AND opens', '-lighthouse ^opens']) {
      expect(() => find(query), query).not.toThrow();
    }
    expect(found('NEAR(lighthouse opens)')).toEqual(['A']);
    expect(found('"lighthouse opens')).toEqual(['A']);
    for (const query of ['', '"', '* ^ -', '   ']) expect(find(query)).toEqual([]);
  });

  it('hides secrets before it cuts, and stays within the size of a hit', () => {
    const id = chat('Long', `${'before '.repeat(200)}lantern vault-value-123 ${'after '.repeat(200)}`);
    const redactor = { text: (t: string) => t.replaceAll('vault-value-123', '[hidden]'), value: (v: unknown) => v };
    const [hit] = new SessionSearch(db, { redactor }).searchAll({ query: 'lantern', archived: false, limit: 5 });
    expect(hit).toMatchObject({ threadId: id });
    expect(hit?.snippet).toContain('lantern [hidden]');
    expect(hit?.snippet.length).toBeLessThanOrEqual(400);
  });

  it('finds the other chats too when one chat holds hundreds of better matches', () => {
    const loud = chat('Loud', ...Array.from({ length: 300 }, () => 'lantern lantern'));
    const quiet = [1, 2, 3].map((n) => chat(`Quiet ${String(n)}`, `Somewhere in a much longer message there is one lantern, number ${String(n)}`));
    const hits = find('lantern');
    expect(hits.slice(0, 3).map((h) => h.threadId)).toEqual([loud, loud, loud]);
    expect(hits.slice(3).map((h) => h.threadId).sort()).toEqual([...quiet].sort());
    expect(find('lantern', { limit: 4 })).toHaveLength(4);
  });

  it('answers in under 100 ms over 20,000 messages, a common word and a single letter included', () => {
    const words = ['alpha', 'budget', 'cedar', 'delta', 'ember', 'falcon', 'garden', 'harbor', 'island', 'jasmine'];
    const insert = db.prepare("INSERT INTO message (id, thread_id, role, text, created_at) VALUES (?, ?, 'user', ?, ?)");
    db.exec('BEGIN');
    const ids = Array.from({ length: 200 }, (_, i) => chat(`Chat ${String(i)}`));
    for (let i = 0; i < 20_000; i += 1) {
      const text = Array.from({ length: 40 }, (_, w) => `${words[(i * 7 + w * 3) % words.length] ?? ''}${w % 5 === 0 ? String((i * w) % 997) : ''}`).join(' ');
      insert.run(`m${String(i)}`, ids[i % ids.length] ?? '', `common ${text}`, new Date(tick + i).toISOString());
    }
    db.exec('COMMIT');
    search.refresh();
    for (const query of ['common', 'c', 'falcon budget', 'harbor99', 'nothing here']) {
      // The best of three: other work on this machine is not what is measured.
      const times = [0, 1, 2].map(() => {
        const start = performance.now();
        find(query);
        return performance.now() - start;
      });
      expect(Math.min(...times), query).toBeLessThan(100);
    }
    // Only the newest matches of a word that is everywhere are ranked; anything rarer is found however old it is.
    db.prepare("UPDATE message_fts SET search_text = 'common lantern' WHERE message_id = 'm0'").run();
    expect(find('common lantern').map((h) => h.messageId)).toEqual(['m0']);
  });
});
