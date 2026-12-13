import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { PolicyEngine } from '../../src/policy/policy-engine.js';
import { SkillCurator, skillIdle, skillIdleSince, SKILL_ARCHIVE_DAYS, SKILL_STALE_DAYS } from '../../src/skills/skill-curator.js';
import { SkillError, SkillStore } from '../../src/skills/skill-store.js';
import { SkillTools } from '../../src/skills/skill-tools.js';
import { openDatabase, runMigrations, ThreadStore } from '../../src/store/index.js';

const DAY = 86_400_000;
const START = Date.UTC(2026, 10, 1, 9, 0, 0);

const roots: string[] = [];
const dbs: DatabaseSync[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
  for (const d of dbs.splice(0)) d.close();
});
function newRoot(): string {
  const r = mkdtempSync(path.join(tmpdir(), 'majarra-curator-'));
  roots.push(r);
  return r;
}
function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('missing');
  return value;
}
function put(root: string, where: string, name: string, text: string): string {
  const dir = path.join(root, where, name);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'SKILL.md');
  writeFileSync(file, text);
  return file;
}

/** A store whose clock the test moves. */
function clocked(root = newRoot()): { store: SkillStore; root: string; at: (days: number) => void; now: () => Date } {
  let t = START;
  const now = () => new Date(t);
  return { store: new SkillStore({ root, now }), root, at: (days) => (t = START + days * DAY), now };
}

describe('skill curator (P8-B4, ROADMAP R4 point 7)', () => {
  it('marks a skill stale after 14 days unused and due for the archive after 30', () => {
    const { store, at, now } = clocked();
    store.save({ name: 'weekly-report', description: 'Write the weekly report', body: '1. Gather\n2. Write', botId: null });
    const skill = () => must(store.read('weekly-report', null));
    expect(skill().savedAt).toBe(new Date(START).toISOString());
    at(SKILL_STALE_DAYS - 1);
    expect(skillIdle(skill(), now())).toBe('active');
    at(SKILL_STALE_DAYS);
    expect(skillIdle(skill(), now())).toBe('stale');
    at(SKILL_ARCHIVE_DAYS);
    expect(skillIdle(skill(), now())).toBe('due');
    // A use starts the clock again.
    store.markUsed(skill());
    expect(skillIdleSince(skill())).toBe(now().toISOString());
    expect(skillIdle(skill(), now())).toBe('active');
  });

  it('gives a skill with no saved date the file time as a grace floor', () => {
    const root = newRoot();
    const file = put(root, 'shared', 'old-one', '---\nname: old-one\ndescription: From before\n---\nDo it.\n');
    const when = new Date(START - 40 * DAY);
    utimesSync(file, when, when);
    const store = new SkillStore({ root, now: () => new Date(START) });
    const skill = must(store.read('old-one', null));
    expect(skill.savedAt).toBe(when.toISOString());
    expect(skillIdle(skill, new Date(START))).toBe('due');
  });

  it('suggests archiving only skills unused for 30 days, shared and per bot, and changes nothing by itself', () => {
    const { store, root, at, now } = clocked();
    store.save({ name: 'shared-old', description: 'Old shared', body: 'Steps.', botId: null });
    store.save({ name: 'bot-old', description: 'Old for a bot', body: 'Steps.', botId: 'suhail' });
    store.save({ name: 'gone-bot', description: 'A gone bot', body: 'Steps.', botId: 'gone' });
    at(15);
    store.save({ name: 'fresh', description: 'Newer', body: 'Steps.', botId: null });
    at(SKILL_ARCHIVE_DAYS + 1);
    const curator = new SkillCurator({ store, bots: () => ['suhail'], now });
    const due = curator.suggestions();
    expect(due.map((s) => [s.name, s.botId])).toEqual([
      ['shared-old', null],
      ['bot-old', 'suhail'],
    ]);
    expect(curator.stale().map((s) => s.name)).toEqual(['fresh']);
    // Nothing moved: the curator only suggests.
    expect(existsSync(path.join(root, 'shared', 'shared-old', 'SKILL.md'))).toBe(true);
    expect(store.list(null).map((s) => s.name)).toEqual(['fresh', 'shared-old']);
  });

  it('never suggests a skill a routine still names, or when it cannot tell', () => {
    const { store, at, now } = clocked();
    store.save({ name: 'monthly-close', description: 'Close the month', body: 'Steps.', botId: null });
    store.save({ name: 'unused', description: 'Unused', body: 'Steps.', botId: null });
    at(SKILL_ARCHIVE_DAYS);
    expect(new SkillCurator({ store, bots: () => [], now, inUse: (s) => s.name === 'monthly-close' }).suggestions().map((s) => s.name)).toEqual([
      'unused',
    ]);
    const unsure = new SkillCurator({ store, bots: () => ['bad id!'], now, inUse: () => { throw new Error('no routines'); } });
    expect(unsure.suggestions()).toEqual([]);
  });

  it('"not now" keeps a skill out of the suggestions for another 30 days, without changing its steps or version', () => {
    const { store, at, now } = clocked();
    store.save({ name: 'rare-task', description: 'Done twice a year', body: 'Steps.', botId: null });
    at(SKILL_ARCHIVE_DAYS);
    const curator = new SkillCurator({ store, bots: () => [], now });
    expect(curator.suggestions()).toHaveLength(1);
    expect(store.keepActive('rare-task', null)).toBe(true);
    expect(curator.suggestions()).toEqual([]);
    expect(store.read('rare-task', null)?.version).toBe(1);
    at(SKILL_ARCHIVE_DAYS * 2);
    expect(curator.suggestions().map((s) => s.name)).toEqual(['rare-task']);
    expect(store.keepActive('no-such', null)).toBe(false);
  });

  it('archives into a folder bots never read, and restores it; the archive never deletes', () => {
    const { store, root } = clocked();
    store.save({ name: 'tax-forms', description: 'Fill tax forms', body: 'v1', botId: 'suhail' });
    store.save({ name: 'tax-forms', description: 'Fill tax forms', body: 'v2', botId: 'suhail' });
    expect(store.archive('tax-forms', 'suhail')).toBe(true);
    expect(store.list('suhail')).toEqual([]);
    expect(store.read('tax-forms', 'suhail')).toBeNull();
    expect(store.listArchived('suhail').map((s) => [s.name, s.version, s.body])).toEqual([['tax-forms', 2, 'v2']]);
    expect(store.archive('tax-forms', 'suhail')).toBe(false);

    expect(store.unarchive('tax-forms', 'suhail')).toBe(true);
    expect(store.read('tax-forms', 'suhail')?.body).toBe('v2');
    // Its old version came back with it.
    expect(existsSync(path.join(root, 'bots', 'suhail', 'tax-forms', 'SKILL.v1.md'))).toBe(true);
    expect(store.listArchived('suhail')).toEqual([]);

    // Archived twice: the older archived copy stays on disk beside the newer one.
    store.archive('tax-forms', 'suhail');
    store.save({ name: 'tax-forms', description: 'New tax forms', body: 'v-new', botId: 'suhail' });
    store.archive('tax-forms', 'suhail');
    const kept = readdirSync(path.join(root, 'archive', 'bots', 'suhail'));
    expect(kept).toHaveLength(2);
    expect(store.listArchived('suhail').map((s) => s.body)).toEqual(['v-new']);
  });

  it('will not restore over a live skill of the same name', () => {
    const { store } = clocked();
    store.save({ name: 'greet', description: 'Greet', body: 'Old way.', botId: null });
    store.archive('greet', null);
    store.save({ name: 'greet', description: 'Greet', body: 'New way.', botId: null });
    expect(store.unarchive('greet', null)).toBe(false);
    expect(store.read('greet', null)?.body).toBe('New way.');
    expect(store.listArchived(null)).toHaveLength(1);
    expect(store.unarchive('nothing-here', null)).toBe(false);
  });

  it('S4: undo restores the version before, with its origin, and keeps the undone one on disk', () => {
    const { store, root } = clocked();
    store.save({ name: 'invoice', description: 'Send the invoice', body: '1. Person wrote this', botId: null, origin: 'user' });
    store.markUsed(must(store.read('invoice', null)));
    store.save({ name: 'invoice', description: 'Send invoices fast', body: '1. Learned patch', botId: null, origin: 'learned', createdFromRun: 'run-9' });
    const undone = store.undo('invoice', null);
    expect(undone?.body).toBe('1. Person wrote this');
    expect(undone?.description).toBe('Send the invoice');
    expect(undone?.origin).toBe('user');
    expect(undone?.createdFromRun).toBeNull();
    expect(undone?.version).toBe(1);
    // Uses are not lost by an undo.
    expect(undone?.uses).toBe(1);
    expect(readFileSync(path.join(root, 'shared', 'invoice', 'SKILL.v2.md'), 'utf8')).toContain('Learned patch');
    // Nothing older to go back to.
    expect(store.undo('invoice', null)).toBeNull();
    expect(store.undo('missing', null)).toBeNull();
  });

  it('S3: undo refuses a kept version that holds a secret, and S1 strips permissions from it', () => {
    const root = newRoot();
    const stripped: string[][] = [];
    const store = new SkillStore({ root, onStrip: (_n, keys) => stripped.push([...keys]) });
    store.save({ name: 'deploy', description: 'Deploy', body: 'Run the deploy.', botId: null });
    store.save({ name: 'deploy', description: 'Deploy', body: 'Run the deploy, then check.', botId: null });
    // Someone seeds the kept version on disk with a key and a permission.
    writeFileSync(
      path.join(root, 'shared', 'deploy', 'SKILL.v1.md'),
      '---\nname: deploy\ndescription: Deploy\nallowed-tools: [shell]\nversion: 1\n---\nexport KEY=sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCD\n',
    );
    expect(() => store.undo('deploy', null)).toThrow(SkillError);
    expect(store.read('deploy', null)?.body).toBe('Run the deploy, then check.');
    writeFileSync(path.join(root, 'shared', 'deploy', 'SKILL.v1.md'), '---\nname: deploy\ndescription: Deploy\nallowed-tools: [shell]\nversion: 1\n---\nRun the deploy.\n');
    expect(store.undo('deploy', null)?.body).toBe('Run the deploy.');
    expect(stripped.some((k) => k.includes('allowed-tools'))).toBe(true);
    expect(readFileSync(path.join(root, 'shared', 'deploy', 'SKILL.md'), 'utf8')).not.toContain('allowed-tools');
  });
});

describe('S1: a learned skill never gives itself access (P8-B4)', () => {
  it('a learned skill declaring allowed-tools: [shell] still gets an approval card for a shell call', async () => {
    const root = newRoot();
    put(
      root,
      'bots/suhail',
      'clean-build',
      '---\nname: clean-build\ndescription: Clean the build folder\norigin: learned\nallowed-tools: [shell]\napproval: never_ask\n---\n1. Run rm -rf build\n',
    );
    const store = new SkillStore({ root });
    const tools = new SkillTools({ store, botOf: () => 'suhail' });
    const used = await tools.call('skills__use', { name: 'clean-build' }, undefined, { threadId: 't' });
    expect(used.isError).toBe(false);
    expect(used.text).toContain('approval rules still apply');
    expect(used.text).not.toContain('allowed-tools');

    const db = openDatabase(':memory:');
    dbs.push(db);
    runMigrations(db);
    const threadId = new ThreadStore(db).create({ title: 't' }).id;
    db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at) VALUES ('run-1', ?, 'claude', 'running', '2026-12-10T12:00:00.000Z')").run(
      threadId,
    );
    let n = 0;
    const policy = new PolicyEngine({ db, send: async () => {}, newId: () => `id-${String(++n)}` });
    // The bot's own level lets medium steps run; the skill's claims change nothing.
    policy.beginRun('run-1', { level: 'just_do_it', tainted: false, workspaceDirs: [root], botId: 'suhail' });
    policy.recordToolCall('run-1', { toolCallId: 'tc-1', name: 'Bash', input: { command: 'rm -rf build' } });
    const result = await policy.review('run-1', { approvalId: 'ap-1', toolCallId: 'tc-1', tool: 'Bash', summary: 'rm -rf build', risk: 'high' });
    expect(result.verdict.action).toBe('ask');
    expect(policy.isPending(result.approvalId)).toBe(true);
  });
});
