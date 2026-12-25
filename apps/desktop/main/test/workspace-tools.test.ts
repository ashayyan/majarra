/** Files and commands for models on an API key, on this PC and on the person's machines. */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { ChatToolChoices, createApiBotEngine, MachineStore, openDatabase, RoomStore, BotStore, chatTeams, runMigrations, ThreadStore, withWorktreeTurns, WorktreeManager, type EngineAdapter, type ServedTools } from '@majarra/core';
import type { EngineEvent } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAbilities, workspaceNeeded, type ChatEnginesDeps } from '../src/abilities.js';
import { createChatWorkspace, forItsChat, WORKSPACE_TOOL_ID, type ChatWorkspace } from '../src/workspace-tools.js';

const FILES = ['Read', 'Write', 'Edit', 'Glob', 'Grep'];
const SHELL = process.platform === 'win32' ? 'PowerShell' : 'Bash';
const SERVER = { name: 'Box', kind: 'ssh', host: 'box.example.com', port: 22, user: 'me', keyFile: null, os: 'linux', workdir: '/home/me' };

let base: string;
let workDir: string;
let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
let machines: MachineStore;
let worktrees: WorktreeManager;
let choices: ChatToolChoices;
let workspace: ChatWorkspace;
let engines: ChatEnginesDeps;

beforeEach(() => {
  base = realpathSync(mkdtempSync(path.join(tmpdir(), 'majarra-workspace-')));
  workDir = path.join(base, 'workspace');
  mkdirSync(workDir);
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
  machines = new MachineStore(db);
  worktrees = new WorktreeManager({ db, rootDir: path.join(workDir, 'worktrees') });
  choices = new ChatToolChoices();
  engines = { threads, bots, machines, rooms: new RoomStore(db), teamFor: chatTeams(db) };
  workspace = createChatWorkspace({
    workerFile: new URL('../../../../packages/core/src/workspace-tools/search-worker.ts', import.meta.url),
    workDir,
    folderOf: (id) => worktrees.cwdFor(id) ?? workDir,
    machineOf: (id) => machines.machineOf(id),
    isChat: (id) => threads.isLive(id),
    off: (id) => choices.off(id).has(WORKSPACE_TOOL_ID),
    keepOutput: () => null,
  });
});
afterEach(() => {
  workspace.stopAll();
  db.close();
  rmSync(base, { recursive: true, force: true, maxRetries: 3 });
});

const chat = (engine?: string): string => {
  const { id } = threads.create({ title: 't' });
  if (engine !== undefined) threads.setChoice(id, { model: 'gpt-x', engine });
  return id;
};
const names = (threadId: string): string[] => workspace.tools.list(threadId).map((t) => t.name);
const on = (threadId: string, machine: unknown): string => {
  machines.setForThread(threadId, machines.add(machine).id);
  return threadId;
};

/** A model on an API key that takes one step and then says it is done. */
function model(name: string, input: unknown): EngineAdapter {
  let turn = 0;
  const line = (choice: unknown): string => `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'gpt-x', choices: [choice] })}\n\n`;
  return createApiBotEngine('openai', {
    workspace: workspace.tools,
    apiKey: async () => 'sk-test',
    model: () => 'gpt-x',
    fetch: async () => {
      const step =
        turn++ === 0
          ? line({ index: 0, delta: { tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name, arguments: JSON.stringify(input) } }] }, finish_reason: 'tool_calls' })
          : line({ index: 0, delta: { content: 'Done.' }, finish_reason: 'stop' });
      return new Response(`${step}data: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });
    },
  });
}

async function run(engine: EngineAdapter, threadId: string, runId: string): Promise<EngineEvent[]> {
  const events: EngineEvent[] = [];
  for await (const e of engine.start({ runId, threadId, prompt: 'go' }, new AbortController().signal)) {
    events.push(e);
    if (e.type === 'approval_request') await engine.send(runId, { type: 'approval_decision', approvalId: e.approvalId, decision: 'approve' });
  }
  return events;
}

describe('where a chat works', () => {
  it('has files and commands on this PC, for a room by its own chat', () => {
    const id = chat();
    expect(names(id)).toEqual([...FILES, SHELL]);
    expect(names(`${id}:5b0c7c62-6f5b-4e0e-9f43-0d6c5b1f1a11`)).toEqual([...FILES, SHELL]);
  });

  it('a chat on an SSH machine is offered Bash only and writes nothing on this PC', async () => {
    const id = on(chat(), SERVER);
    expect(names(id)).toEqual(['Bash']);
    expect(await workspace.tools.prepare(id, 'Write', { file_path: 'a.txt', content: 'x' })).toHaveProperty('problem');
    await run(model('Write', { file_path: 'a.txt', content: 'x' }), id, 'r1');
    expect(readdirSync(workDir)).toEqual([]);
  });

  it('in WSL keeps the files of this PC, in a container has commands only, and on a Windows server nothing', () => {
    expect(names(on(chat(), { name: 'U', kind: 'wsl', distro: 'Ubuntu' }))).toEqual([...FILES, 'Bash']);
    expect(names(on(chat(), { name: 'C', kind: 'docker', container: 'web', context: null, workdir: '/app' }))).toEqual(['Bash']);
    expect(names(on(chat(), { ...SERVER, name: 'W', os: 'windows', workdir: 'C:\\w' }))).toEqual([]);
  });

  it("a chat with a git copy works in it and the turn's diff shows the edit", async () => {
    const repo = path.join(base, 'repo');
    mkdirSync(repo);
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo });
    git('init', '-q');
    writeFileSync(path.join(repo, 'one.txt'), '1\n');
    git('add', '.');
    git('commit', '-qm', 'one');
    const id = chat();
    expect(await worktrees.create(id, repo)).toMatchObject({ problem: null });
    db.prepare("INSERT INTO run (id, thread_id, status, engine, started_at) VALUES ('r1', ?, 'running', 'openai', '2026-12-24T00:00:00.000Z')").run(id);
    await run(withWorktreeTurns(model('Write', { file_path: 'new.txt', content: 'hello\n' }), worktrees), id, 'r1');
    await worktrees.turnEnded(id, 'r1');
    expect((await worktrees.diff(id, 'r1')).files.map((f) => f.path)).toEqual(['new.txt']);
    expect(existsSync(path.join(repo, 'new.txt'))).toBe(false);
    expect(existsSync(path.join(workDir, 'new.txt'))).toBe(false);
  });

  it('turned off for a chat, the tools are not offered', async () => {
    const id = chat();
    choices.set(id, [WORKSPACE_TOOL_ID]);
    expect(names(id)).toEqual([]);
    expect(await workspace.tools.prepare(id, 'Read', { file_path: 'a.txt' })).toHaveProperty('problem');
    choices.set(id, []);
    expect(names(id)).toHaveLength(6);
  });

  it('a background job gets none, and neither does a deleted chat', () => {
    expect(names('job-1')).toEqual([]);
    expect(names('3f2504e0-4f89-41d3-9a0c-0305e82c3301')).toEqual([]);
    const id = chat();
    threads.markDeleted(id, { forgetFacts: false });
    expect(names(id)).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')('stop all ends a running command', async () => {
    const id = chat();
    const ready = await workspace.tools.prepare(id, 'Bash', { command: 'echo $$ > pid; sleep 60; echo done > late' });
    if ('problem' in ready) throw new Error(ready.problem);
    const running = ready.run(new AbortController().signal);
    const pid = path.join(workDir, 'pid');
    await expect.poll(() => existsSync(pid) && readFileSync(pid, 'utf8') !== '').toBe(true);
    const at = Date.now();
    workspace.stopAll();
    expect(await running).toMatchObject({ isError: true });
    expect(Date.now() - at).toBeLessThan(5_000);
    expect(existsSync(path.join(workDir, 'late'))).toBe(false);
  });
});

describe('which chats need them', () => {
  it('Claude Code is not offered them', () => {
    const needed = workspaceNeeded(engines);
    expect(needed(chat())).toBe(false);
    expect(needed(chat('codex'))).toBe(false);
    expect(needed(chat('openai'))).toBe(true);
  });

  it('a chat whose backup is on an API key needs them too', () => {
    const bot = bots.create({ name: 'B', avatar: 'oasis', engine: 'claude', fallbacks: [{ engine: 'openai', model: 'gpt-x' }] });
    expect(workspaceNeeded(engines)(threads.create({ title: 't', botId: bot.id }).id)).toBe(true);
  });
});

describe('what the model of a chat can do', () => {
  const abilities = (pictures = true) => createAbilities({ ...engines, workspace, modelOf: () => 'gpt-x', makesPictures: () => Promise.resolve(pictures) });
  const of = (threadId: string | null, botId: string | null = null) => abilities()({ threadId, botId });

  it('goes by the engine, the machine and the switch of the chat', async () => {
    expect(await of(null)).toEqual({ files: true, commands: true, pictures: 'yes', research: true, makePictures: true });
    expect(await of(chat('openai'))).toEqual({ files: true, commands: true, pictures: 'yes', research: true, makePictures: true });
    expect(await of(chat('devin'))).toEqual({ files: true, commands: true, pictures: 'no', research: false, makePictures: false });
    expect(await of(on(chat('openai'), SERVER))).toEqual({ files: false, commands: true, pictures: 'yes', research: true, makePictures: false });
    expect(await of(on(chat(), { ...SERVER, name: 'Two' }))).toMatchObject({ files: true, commands: true, research: false, makePictures: false });
    const off = chat('openai');
    choices.set(off, [WORKSPACE_TOOL_ID]);
    expect(await of(off)).toMatchObject({ files: false, commands: false });
    expect(await abilities(false)({ threadId: null, botId: null })).toMatchObject({ makePictures: false });
  });

  it('for a new chat goes by the bot', async () => {
    const bot = bots.create({ name: 'B', avatar: 'oasis', engine: 'openai', model: 'gpt-3.5-turbo' });
    expect(await of(null, bot.id)).toMatchObject({ files: true, commands: true, pictures: 'no', research: true });
    machines.setForBot(bot.id, machines.add(SERVER).id);
    expect(await of(null, bot.id)).toMatchObject({ files: false, commands: true, makePictures: false });
  });
});

describe("tools in a room's chat", () => {
  it('are used as the chat, whichever member asks', async () => {
    const seen: unknown[] = [];
    const tools: ServedTools = {
      list: (context) => {
        seen.push(context);
        return Promise.resolve([]);
      },
      call: (_name, _args, _signal, context) => {
        seen.push(context);
        return Promise.resolve({ text: '', isError: false });
      },
    };
    const id = chat();
    const own = forItsChat(tools);
    await own.list({ threadId: `${id}:${id}` });
    await own.call('a', {}, new AbortController().signal, { threadId: id });
    await own.list();
    expect(seen).toEqual([{ threadId: id }, { threadId: id }, undefined]);
  });
});
