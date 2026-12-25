/** The person's own search over all their chats, beside the bots' search, which keeps its limits. */
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { chatHitSchema } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { itemPrompt, planPrompt } from '../../src/jobs/job-protocol.js';
import { SessionSearch } from '../../src/memory/session-search.js';
import { withUntrustedContext } from '../../src/orchestrator/orchestrator.js';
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

describe('what Majarra writes for a bot', () => {
  const GOAL = 'Put the lantern shop online';
  const NOTES = 'Up.\n\n```majarra-chose\n{"question": "Which format", "choice": "Markdown"}\n```\n\n```majarra-done\n{}\n```';
  const briefOf = (label: string): string =>
    withUntrustedContext(`You are ${label} in the team "Lantern crew". Do the work.\n\nThe words of the person:\n${GOAL}\n\nYour answer goes to Merger.`, { source: 'the team "Lantern crew"', text: 'The chat so far', brief: true });
  const reply = (threadId: string, text: string): void => {
    db.prepare("INSERT INTO message (id, thread_id, role, text, created_at) VALUES (?, ?, 'assistant', ?, ?)").run(randomUUID(), threadId, text, new Date((tick += 1000)).toISOString());
  };
  const roleChat = (label: string, parent: string): string => {
    const id = chat(`Helper: ${label} (for ${threads.summary(parent)?.title ?? ''})`, briefOf(label));
    db.prepare("INSERT OR IGNORE INTO model_team_run (id, thread_id, team_json, prompt_hash, status, started_at) VALUES (?, ?, '{}', ?, 'done', 'x')").run(`t-${parent}`, parent, 'a'.repeat(64));
    db.prepare("INSERT INTO model_team_role_run (team_run_id, position, role_json, thread_id, estimate_json, status, state) VALUES (?, (SELECT COUNT(*) FROM model_team_role_run), '{}', ?, '{}', 'done', 'done')").run(`t-${parent}`, id);
    return id;
  };
  const goalChat = (): string => {
    const step = itemPrompt({ goal: GOAL, title: 'Build the pages', evidence: { kind: 'file', path: 'a.html' }, position: 0, total: 2 });
    const id = chat('Shop', planPrompt(GOAL, []), planPrompt(GOAL, [], { retry: true }), step, step);
    reply(id, NOTES);
    return id;
  };

  it('is never found, and a goal is found once as the sentence of the person', () => {
    const id = goalChat();
    roleChat('Builder', id);
    expect(find('lantern').map((h) => [h.threadId, h.role, h.snippet])).toEqual([[id, 'user', GOAL]]);
    for (const query of ['majarra', 'chose', 'evidence', 'team crew', 'instructions', 'break it into']) expect(find(query).filter((h) => h.messageId !== null), query).toEqual([]);
    expect(find('markdown').map((h) => h.snippet)).toEqual(['Up. Which format: Markdown']);
  });

  it('goes out of an index an earlier version made, and what the person said stays', () => {
    const id = goalChat();
    roleChat('Builder', id);
    chat('Mine', 'The person\'s goal is a lantern');
    // As it was: every message word for word.
    db.exec("INSERT INTO message_fts (rowid, search_text, message_id) SELECT rowid, lower(text), id FROM message");
    db.exec('UPDATE message_fts_state SET last_rowid = (SELECT MAX(rowid) FROM message)');
    expect(new SessionSearch(db).searchAll({ query: 'lantern', archived: false, limit: 20 }).map((h) => [h.title, h.snippet]).sort()).toEqual([
      ['Mine', "The person's goal is a lantern"],
      ['Shop', GOAL],
    ]);
    expect(find('majarra')).toEqual([]);
    expect(db.prepare('SELECT COUNT(*) AS n FROM message_fts').get()).toEqual({ n: 3 });
  });

  it("a review that sent the work back is found by what the chat shows, not by the marker its team reads", () => {
    const id = chat('Reviewer', 'hello');
    reply(id, 'SEND BACK:\nThe page has no title.');
    // As an earlier version indexed it.
    db.exec("INSERT INTO message_fts (rowid, search_text, message_id) SELECT rowid, lower(text), id FROM message");
    db.exec('UPDATE message_fts_state SET last_rowid = (SELECT MAX(rowid) FROM message)');
    search = new SessionSearch(db);
    expect(find('sent back').map((h) => h.snippet)).toEqual(['Sent back: The page has no title.']);
    expect(find('send back')).toEqual([]);
    reply(id, 'SEND BACK TO Writer: no date.');
    expect(find('writer').map((h) => h.snippet)).toEqual(['Sent back to Writer: no date.']);
  });

  it("the chats of a team and of helpers count as part of the chat they work for", () => {
    const top = chat('Shop', 'hello');
    const other = chat('Garden', 'a compass here');
    for (const label of ['Planner', 'Builder', 'Reviewer', 'Merger', 'Tester']) {
      const id = roleChat(label, top);
      reply(id, 'compass compass');
      reply(id, 'compass');
    }
    const hits = find('compass');
    expect(hits).toHaveLength(4);
    expect(hits.filter((h) => h.threadId === other)).toHaveLength(1);
    // By name: the chat itself, not each chat that carries its title.
    expect(find('shop').filter((h) => h.messageId === null).map((h) => h.threadId)).toEqual([top]);
    expect(find('for shop').filter((h) => h.messageId === null)).toHaveLength(1);
  });

  it("a task a bot gave its helper is the bot's, and what the person wrote there is theirs", () => {
    const top = chat('Top', 'hello');
    const helper = chat('Helper', 'Count the anchors', 'also the small anchors');
    db.prepare("INSERT INTO delegate_task (id, parent_thread_id, child_thread_id, title, status, created_at, updated_at) VALUES ('d', ?, ?, 'x', 'done', 'x', 'x')").run(top, helper);
    expect(find('anchors').map((h) => [h.role, h.snippet]).sort()).toEqual([
      ['assistant', 'Count the anchors'],
      ['user', 'also the small anchors'],
    ]);
  });
});
