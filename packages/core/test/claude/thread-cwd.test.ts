/**
 * P7-B4: a chat with its own git worktree runs its Claude process there. The working folder is
 * asked per thread, and a change (a copy made or thrown away) starts a new process in the new one.
 */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { collect } from '../contract/engine-contract.js';
import { closeReplayAdapters, replayAdapter } from './replay.js';

let dir = '';
let argvLog = '';
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'majarra-cwd-')));
  argvLog = join(dir, 'argv.jsonl');
});
afterEach(async () => {
  await closeReplayAdapters();
  rmSync(dir, { recursive: true, force: true });
});

const spawns = (): { pid: number; cwd: string }[] =>
  readFileSync(argvLog, 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as { pid: number; cwd: string });

describe('ClaudeAdapter working folder per thread (P7-B4)', () => {
  it('starts each thread in its own folder and restarts when that folder changes', async () => {
    const shared = join(dir, 'shared');
    const copy = join(dir, 'copy');
    mkdirSync(shared);
    mkdirSync(copy);
    const folders = new Map<string, string>();
    const engine = replayAdapter({
      cwd: (threadId) => folders.get(threadId) ?? shared,
      env: { MAJARRA_REPLAY_ARGV_LOG: argvLog },
    });
    await collect(engine, 'echo one', { threadId: 't1' });
    await collect(engine, 'echo two', { threadId: 't1' });
    folders.set('t1', copy);
    await collect(engine, 'echo three', { threadId: 't1' });
    await collect(engine, 'echo other', { threadId: 't2' });
    expect(spawns().map((s) => s.cwd)).toEqual([shared, copy, shared]);
  });
});
