import { mkdir, mkdtemp, realpath, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BotStore, LibraryStore, LibraryWatch, openDatabase, runMigrations, ThreadStore, writeDocx } from '../../src/index.js';
import { createRedactor } from '../../src/secrets/redact.js';

const STARTED = '2026-12-24T10:00:00.000Z';
const ENDED = '2026-12-24T10:05:00.000Z';
let db: DatabaseSync;
let dir: string;
let library: LibraryStore;
let watch: LibraryWatch;
let copy: boolean;
let chats: { botId: string; threadId: string }[];

beforeEach(async () => {
  dir = await realpath(await mkdtemp(path.join(tmpdir(), 'majarra-watch-')));
  db = openDatabase(':memory:');
  runMigrations(db);
  copy = false;
  chats = ['Atlas', 'Nova'].map((name) => {
    const botId = new BotStore(db).create({ name, avatar: 'sky' }).id;
    return { botId, threadId: new ThreadStore(db).create({ title: name, botId }).id };
  });
  library = new LibraryStore({ db, redactor: createRedactor() });
  watch = new LibraryWatch({ db, library, folderFor: () => ({ dir, copy }), sheetWords: () => Promise.resolve('Rent 900') });
});
afterEach(async () => {
  db.close();
  await rm(dir, { recursive: true, force: true });
});

let runs = 0;
function run(chat: number, { from = STARTED, to = ENDED as string | null, calls = [] as string[] } = {}): { threadId: string; runId: string } {
  const { botId, threadId } = chats[chat] ?? { botId: '', threadId: '' };
  const runId = `run-${String(++runs)}`;
  db.prepare('INSERT INTO run (id, thread_id, bot_id, engine, status, started_at, ended_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(runId, threadId, botId, 'claude', to === null ? 'running' : 'done', from, to);
  for (const [i, input] of calls.entries())
    db.prepare('INSERT INTO tool_run (id, run_id, tool, input_json, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(`${runId}-${String(i)}`, runId, 'Write', input, 'done', from, from);
  return { threadId, runId };
}
async function put(name: string, data: string | Uint8Array = name, at = '2026-12-24T10:01:00.000Z'): Promise<void> {
  const file = path.join(dir, name);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, data);
  await utimes(file, new Date(at), new Date(at));
}
const names = () => library.list().items.map((i) => i.name);

describe('after a run', () => {
  it('finds what changed since it began, with its kind and its words', async () => {
    await put('old.md', 'x', '2026-12-24T09:59:00.000Z');
    await put('notes/plan.md', 'pack the bags');
    await put('report.docx', writeDocx({ title: 'Report', blocks: [{ kind: 'paragraph', text: 'Sales grew' }] }), '2026-12-24T10:02:00.000Z');
    await put('costs.xlsx', 'x', '2026-12-24T10:03:00.000Z');
    await put('page.html', '<style>p{color:red}</style><p>Hello <b>there</b></p>', '2026-12-24T10:00:30.000Z');
    await put('program.exe');
    expect(await watch.runEnded(run(0))).toBe(4);
    expect(library.list().items.map((i) => [i.name, i.kind, i.botId, i.threadId])).toEqual(
      [['costs.xlsx', 'sheet'], ['report.docx', 'document'], ['plan.md', 'text'], ['page.html', 'page']].map((x) => [...x, chats[0]?.botId, chats[0]?.threadId]),
    );
    expect(['bags', 'grew', '900', 'there', 'color'].map((find) => library.list({ find }).items.map((i) => i.name))).toEqual([['plan.md'], ['report.docx'], ['costs.xlsx'], ['page.html'], []]);
    expect(await watch.runEnded(run(0))).toBe(0);
  });

  it("leaves out hidden files, secrets, packages, links and other chats' copies", async () => {
    for (const name of ['.env', '.git/a.md', 'node_modules/a/readme.md', 'worktrees/t2/a.md', 'handovers/t2/b.md', 'credentials.json', '.majarra-1.tmp', 'src/worktrees/ok.md']) await put(name);
    await symlink(path.join(dir, 'src'), path.join(dir, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
    await watch.runEnded(run(0));
    expect(names()).toEqual(['ok.md']);
  });

  it('takes only documents and tables from a copy of a git project', async () => {
    copy = true;
    for (const name of ['readme.md', 'src/app.ts', 'report.pdf', 'out/data.csv']) await put(name);
    await watch.runEnded(run(0));
    expect(names().toSorted()).toEqual(['data.csv', 'report.pdf']);
  });

  it('looks at no more than its share of a large folder and records the newest', async () => {
    await mkdir(path.join(dir, 'many'));
    await Promise.all(Array.from({ length: 230 }, (_, i) => put(`many/f${String(i)}.txt`, String(i), new Date(Date.parse(STARTED) + i * 1000).toISOString())));
    expect(await watch.runEnded(run(0))).toBe(200);
    expect(library.list().items[0]?.name).toBe('f229.txt');
    expect(library.list({ find: 'f29' }).items).toEqual([]);
  });

  it('does not guess the bot when two runs shared the folder', async () => {
    await put('ours.md');
    await put('theirs.md');
    await put('unknown.md');
    await put('report.csv');
    await put('my-report.csv');
    await put('plan.md');
    await put('plan.md.txt');
    run(1, { from: '2026-12-24T10:04:00.000Z', to: null, calls: [JSON.stringify({ file_path: path.join(dir, 'theirs.md') }), JSON.stringify({ command: 'python make.py\nreport.csv is next: echo a>my-report.csv' })] });
    await watch.runEnded(run(0, { calls: [JSON.stringify({ file_path: 'ours.md', content: 'x' }), JSON.stringify({ command: `cat "${dir}\\my-report.csv"; mv x plan.md.txt` })] }));
    const by = Object.fromEntries(library.list().items.map((i) => [i.name, [i.botId, i.threadId]]));
    expect(by).toEqual({ 'ours.md': [chats[0]?.botId, chats[0]?.threadId], 'theirs.md': [chats[1]?.botId, chats[1]?.threadId], 'unknown.md': [null, null], 'report.csv': [chats[1]?.botId, chats[1]?.threadId], 'my-report.csv': [null, null], 'plan.md': [null, null], 'plan.md.txt': [chats[0]?.botId, chats[0]?.threadId] });
  });

  it('finds after a start what the end of the app cut short, once', async () => {
    const minute = (n: number) => new Date(Date.now() + n * 60_000).toISOString();
    await put('before.md', 'x', minute(1));
    run(0, { from: minute(0), to: null });
    // The first start with a library: what is older stays out of it.
    expect(await watch.recover()).toBe(0);
    run(0, { from: minute(1), to: null, calls: [JSON.stringify({ file_path: 'crashed.md' })] });
    const quit = run(1, { from: minute(1), to: minute(3) });
    db.prepare("UPDATE run SET status = 'cancelled' WHERE id = ?").run(quit.runId);
    run(1, { from: minute(1), to: minute(2) });
    await put('crashed.md', 'x', minute(2));
    await put('before.md', 'x', minute(0.5));
    expect(await watch.recover()).toBe(1);
    expect(library.list().items.map((i) => [i.name, i.botId])).toEqual([['crashed.md', chats[0]?.botId]]);
    expect(await new LibraryWatch({ db, library, folderFor: () => ({ dir, copy }), sheetWords: () => Promise.resolve(null) }).recover()).toBe(0);
  });

  describe('after a start', () => {
    const START = Date.now() + 60_000;
    const at = (seconds: number) => new Date(START + seconds * 1_000).toISOString();
    const stopped = (chat: number, from: number, to: number | null) => {
      const made = run(chat, { from: at(from), to: to === null ? null : at(to) });
      if (to !== null) db.prepare("UPDATE run SET status = 'cancelled' WHERE id = ?").run(made.runId);
      return made;
    };
    const credit = () => Object.fromEntries(library.list().items.map((i) => [i.name, i.threadId]));
    const next = (folderFor = () => ({ dir, copy })) => new LibraryWatch({ db, library, folderFor, sheetWords: () => Promise.resolve(null) });

    it('gives a run only what changed while it worked, not what the person wrote after it', async () => {
      await watch.recover();
      // One the app did not get to look at, and one of another chat that the end of the app cut short.
      stopped(0, 0, 10);
      stopped(1, 100, null);
      db.prepare("INSERT INTO run_event (thread_id, seq, kind, run_id, payload, at) VALUES (?, 999, 'text', ?, '{}', ?)").run(chats[1]?.threadId ?? '', `run-${String(runs)}`, at(120));
      for (const [name, second] of [['made.md', 9], ['between.md', 60], ['cut.md', 119], ['mine.md', 3 * 86_400]] as const) await put(name, name, at(second));
      expect(await next().recover()).toBe(2);
      expect(credit()).toEqual({ 'made.md': chats[0]?.threadId, 'cut.md': chats[1]?.threadId });
    });

    it('counts a run that was silent until the last beat of the app', async () => {
      await watch.recover();
      stopped(0, 0, null);
      db.prepare("INSERT INTO app_meta (key, value, updated_at) VALUES ('library_alive_at', ?, ?)").run(at(600), at(600));
      await put('slow.md', 'x', at(590));
      await put('mine.md', 'x', at(660));
      await next().recover();
      expect(credit()).toEqual({ 'slow.md': chats[0]?.threadId });
      next().beat();
      expect(db.prepare("SELECT value FROM app_meta WHERE key = 'library_alive_at'").get()).not.toEqual({ value: at(600) });
    });

    it('looks at a folder once for all its runs, at none that was looked at, and at no file before it is time', async () => {
      await watch.recover();
      let looks = 0;
      const counted = next(() => (looks++, { dir, copy }));
      const seen = stopped(0, 0, 10);
      await put('seen.md', 'x', at(5));
      await watch.runEnded(seen);
      // Changed since, by the person: the look at the start does not credit it to the run.
      await put('seen.md', 'y', at(6));
      expect(await counted.recover()).toBe(0);
      expect(looks).toBe(0);

      db.prepare("UPDATE app_meta SET value = ? WHERE key = 'library_looked_at'").run(at(0));
      for (let i = 1; i <= 30; i++) stopped(0, 10 + i, 11 + i);
      const reads = vi.spyOn(watch, 'wordsOf');
      await put('late.md', 'x', at(20));
      let ready: () => void = () => undefined;
      const done = watch.recover(new Promise<void>((resolve) => (ready = resolve)));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(reads).not.toHaveBeenCalled();
      ready();
      expect(await done).toBe(1);
      expect(reads).toHaveBeenCalledTimes(1);
    });
  });

  it('counts no run beside another that the end of the app cut short long ago', async () => {
    run(1, { to: null });
    await watch.recover();
    const from = new Date(Date.now() + 1_000).toISOString();
    await put('mine.md', 'x', new Date(Date.now() + 2_000).toISOString());
    await watch.runEnded(run(0, { from, to: new Date(Date.now() + 3_000).toISOString() }));
    expect(library.list().items.map((i) => i.botId)).toEqual([chats[0]?.botId]);
  });

  it('looks nowhere for a chat that works on another machine', async () => {
    await put('a.md');
    const far = new LibraryWatch({ db, library, folderFor: () => null, sheetWords: () => Promise.resolve(null) });
    expect(await far.runEnded(run(0))).toBe(0);
    expect(await watch.runEnded({ threadId: chats[0]?.threadId ?? '', runId: 'none' })).toBe(0);
  });
});
