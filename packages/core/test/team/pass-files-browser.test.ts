/**
 * P12-C3: hand files and the browser between bots. Files named in a handoff brief must be files
 * inside the bots' workspace; the browser moves to a chat this chat handed a task to, never in the
 * middle of a step, and only with the person's yes.
 */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ScreenQueue } from '../../src/browser/screen-queue.js';
import { FakeEngine } from '../../src/engines/fake-engine.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { decideApproval, personOnlyTool } from '../../src/policy/approval-policy.js';
import { PolicyEngine, type RunPolicy } from '../../src/policy/policy-engine.js';
import { MemoryAllowRules } from '../../src/policy/always-allow.js';
import { BotStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { Delegator } from '../../src/team/delegate.js';
import { DelegateTools, PASS_BROWSER_TOOL } from '../../src/team/delegate-tools.js';
import { Handoff, HandoffError, briefText, filesInside, readBrief } from '../../src/team/handoff.js';

const done = { kind: 'emit', event: { type: 'result', status: 'completed' } } as const;

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
let orchestrator: Orchestrator;
let work: string;
let outside: string;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
  orchestrator = new Orchestrator({
    db,
    threads,
    engine: new FakeEngine({ scripts: { plain: [done] } }),
    onEvent: () => undefined,
    threadConfigFor: (id) => bots.threadConfig(id),
  });
  const root = mkdtempSync(path.join(tmpdir(), 'majarra-c3-'));
  work = path.join(root, 'workspace');
  outside = path.join(root, 'outside');
  mkdirSync(path.join(work, 'drafts'), { recursive: true });
  mkdirSync(outside);
  writeFileSync(path.join(work, 'drafts', 'post.md'), 'draft');
  writeFileSync(path.join(work, 'notes.txt'), 'notes');
  writeFileSync(path.join(outside, 'secret.txt'), 'no');
});
afterEach(() => {
  db.close();
  rmSync(path.dirname(work), { recursive: true, force: true });
});

const brief = (extra: Record<string, unknown> = {}) => ({ to: 'Writer', title: 'Draft the launch post', goal: 'Write it.', ...extra });

function setup(options: { workspace?: boolean } = {}) {
  bots.create({ name: 'Writer', avatar: 'sky' });
  const planner = bots.create({ name: 'Planner', avatar: 'sky' });
  const asking = threads.create({ title: 'Launch', botId: planner.id }).id;
  const handoff = new Handoff({ db, threads, bots, orchestrator, ...(options.workspace !== false && { workspaceDir: work }) });
  return { asking, handoff };
}

describe('files in a handoff brief', () => {
  it('reads a file list: trimmed, one line each, no repeats, no absolute paths or ..', () => {
    expect(readBrief(brief({ files: [' drafts/post.md ', 'drafts\\post.md', 'notes.txt'] })).files).toEqual(['drafts/post.md', 'notes.txt']);
    expect(readBrief(brief({ files: [] })).files).toBeUndefined();
    for (const bad of [['/etc/passwd'], ['C:/x.txt'], ['../outside/secret.txt'], ['a/../../b'], ['two\nlines'], [''], [3], 'notes.txt']) {
      expect(() => readBrief(brief({ files: bad }))).toThrow(HandoffError);
    }
    expect(() => readBrief(brief({ files: Array.from({ length: 21 }, (_, i) => `f${String(i)}.txt`) }))).toThrow(HandoffError);
  });

  it('lists the files for the receiver under the brief', () => {
    expect(briefText(readBrief(brief({ files: ['drafts/post.md'] })))).toContain('Files handed to you (in the workspace):\n- drafts/post.md');
  });

  it('accepts only plain files inside the workspace, following links', () => {
    expect(filesInside(work, ['drafts/post.md', 'notes.txt'])).toBe(true);
    expect(filesInside(work, ['drafts'])).toBe(false);
    expect(filesInside(work, ['missing.txt'])).toBe(false);
    symlinkSync(path.join(outside, 'secret.txt'), path.join(work, 'link.txt'));
    expect(filesInside(work, ['link.txt'])).toBe(false);
    symlinkSync(path.join(work, 'notes.txt'), path.join(work, 'inner.txt'));
    expect(filesInside(work, ['inner.txt'])).toBe(true);
    expect(filesInside(path.join(work, 'nope'), ['notes.txt'])).toBe(false);
  });

  it('hands the files to the other bot, and refuses a list with any file outside', () => {
    const { asking, handoff } = setup();
    const result = handoff.run({ threadId: asking, brief: readBrief(brief({ files: ['drafts/post.md'] })) });
    const message = db.prepare("SELECT text FROM message WHERE thread_id = ? AND role = 'user'").get(result.threadId) as { text: string };
    expect(message.text).toContain('> - drafts/post.md');
    symlinkSync(path.join(outside, 'secret.txt'), path.join(work, 'link.txt'));
    const before = threads.list().length;
    expect(() => handoff.run({ threadId: asking, brief: readBrief(brief({ files: ['notes.txt', 'link.txt'] })) })).toThrow(
      expect.objectContaining({ code: 'BAD_FILES' }),
    );
    // Nothing was started for the refused brief.
    expect(threads.list().length).toBe(before);
  });

  it('refuses files when it has no workspace', () => {
    const { asking, handoff } = setup({ workspace: false });
    expect(() => handoff.run({ threadId: asking, brief: readBrief(brief({ files: ['notes.txt'] })) })).toThrow(
      expect.objectContaining({ code: 'BAD_FILES' }),
    );
  });
});

describe('ScreenQueue.pass', () => {
  it('moves the screen from its holder to another chat, ahead of anyone waiting', async () => {
    const screen = new ScreenQueue({ idleMs: 60_000, waitMs: 60_000 });
    await screen.run('a', () => Promise.resolve(1));
    const waiting = screen.run('c', () => Promise.resolve('c'));
    expect(screen.pass('b', 'a')).toBe(false);
    expect(screen.pass('a', 'a')).toBe(false);
    expect(screen.pass('a', 'b')).toBe(true);
    expect(screen.holder()).toBe('b');
    expect(await screen.run('b', () => Promise.resolve('b'))).toEqual({ ok: true, value: 'b' });
    // The chat that waited is still waiting; the one that passed waits like any other.
    expect(screen.waiting()).toBe(1);
    screen.release('b');
    expect(await waiting).toEqual({ ok: true, value: 'c' });
  });

  it('never moves during a step, and lets the new holder steps that were waiting go', async () => {
    const screen = new ScreenQueue({ idleMs: 60_000, waitMs: 60_000 });
    let finish: () => void = () => undefined;
    const step = screen.run('a', () => new Promise<void>((r) => (finish = r)));
    const bWaits = screen.run('b', () => Promise.resolve('b'));
    await new Promise<void>((r) => setTimeout(r, 0));
    expect(screen.pass('a', 'b')).toBe(false);
    finish();
    await step;
    expect(screen.pass('a', 'b')).toBe(true);
    expect(await bWaits).toEqual({ ok: true, value: 'b' });
    expect(screen.waiting()).toBe(0);
  });
});

describe('the pass_browser tool', () => {
  it('is listed only after a handoff, and passes the browser to that chat', async () => {
    const { asking, handoff } = setup();
    const screen = new ScreenQueue();
    const tools = new DelegateTools({ delegator: new Delegator({ db, threads, orchestrator }), handoff, screen });
    expect((await tools.list({ threadId: asking })).map((t) => t.name)).not.toContain('team__pass_browser');
    const handed = handoff.run({ threadId: asking, brief: readBrief(brief()) });
    expect((await tools.list({ threadId: asking })).map((t) => t.name)).toContain('team__pass_browser');
    expect(tools.hints(PASS_BROWSER_TOOL)).toEqual({ hints: { readOnly: false }, trusted: true });

    // Not the holder yet: nothing moves.
    const early = await tools.call('team__pass_browser', { title: 'Draft the launch post' }, undefined, { threadId: asking });
    expect(early.isError).toBe(true);
    await screen.run(asking, () => Promise.resolve());
    const unknown = await tools.call('team__pass_browser', { title: 'Something else' }, undefined, { threadId: asking });
    expect(unknown).toMatchObject({ isError: true });
    expect(unknown.text).toContain('did not hand a task');
    const passed = await tools.call('team__pass_browser', { title: '  draft the  LAUNCH post ' }, undefined, { threadId: asking });
    expect(passed.isError).toBe(false);
    expect(screen.holder()).toBe(handed.threadId);
    // The receiving chat cannot pass it back: it handed nothing on.
    expect((await tools.list({ threadId: handed.threadId })).map((t) => t.name)).not.toContain('team__pass_browser');
  });

  it('is not served without a screen', async () => {
    const { asking, handoff } = setup();
    handoff.run({ threadId: asking, brief: readBrief(brief()) });
    const tools = new DelegateTools({ delegator: new Delegator({ db, threads, orchestrator }), handoff });
    expect((await tools.list({ threadId: asking })).map((t) => t.name)).not.toContain('team__pass_browser');
    expect(tools.owns('team__pass_browser')).toBe(false);
    expect(tools.hints(PASS_BROWSER_TOOL)).toBeUndefined();
  });
});

describe('passing the browser asks the person first', () => {
  const call = { tool: PASS_BROWSER_TOOL, engineRisk: 'medium' as const, input: { title: 'x' }, hints: { readOnly: false }, trustHints: true };

  it('asks at every level, whatever the yes rules say', () => {
    expect(personOnlyTool(PASS_BROWSER_TOOL)).toBe(true);
    expect(personOnlyTool('mcp__majarra__team__handoff')).toBe(false);
    const rules = { send: 'no_ask', publish: 'no_ask', delete: 'no_ask', write: 'no_ask', spend: 'ask', password: 'ask' } as const;
    for (const level of ['ask_always', 'ask_risky', 'just_do_it', 'full_access'] as const) {
      expect(decideApproval({ level, tainted: false, workspaceDirs: ['/w'], yesRules: rules }, call).action).toBe('ask');
    }
  });

  it('holds for the person with nothing offered, and an earlier yes does not cover the next pass', async () => {
    const threadId = threads.create({ title: 't' }).id;
    db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at) VALUES ('run-1', ?, 'claude', 'running', '2026-12-12T00:00:00.000Z')").run(
      threadId,
    );
    let n = 0;
    const rules = new MemoryAllowRules();
    rules.add('bot-a', { kind: 'tool', tool: PASS_BROWSER_TOOL, value: '' });
    const policy = new PolicyEngine({ db, send: async () => undefined, newId: () => `id-${String(++n)}`, earlierYesMs: 60_000, allowRules: rules });
    const policyFor: RunPolicy = { level: 'full_access', tainted: false, workspaceDirs: ['/w'], job: threadId, botId: 'bot-a' };
    policy.beginRun('run-1', policyFor);
    const ask = async () => {
      const toolCallId = `tc-${String(++n)}`;
      policy.recordToolCall('run-1', { toolCallId, name: PASS_BROWSER_TOOL, input: { title: 'x' } });
      return policy.review('run-1', { approvalId: `ap-${String(n)}`, toolCallId, tool: PASS_BROWSER_TOOL, summary: 'pass', risk: 'medium' });
    };
    const first = await ask();
    expect(first.verdict.action).toBe('ask');
    expect(policy.alwaysOffer(first.approvalId)).toBeNull();
    await policy.decide(first.approvalId, 'approve');
    expect((await ask()).verdict.action).toBe('ask');
  });
});
