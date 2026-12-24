/**
 * A model behind an API works with Majarra's own files and commands. Its calls must be judged as the
 * same calls from Claude Code are: same tools, same input names, whole paths.
 */
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CHAT_MODES } from '@majarra/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { classifyClaudeTool, decideApproval, GodMode, type PreparedCall } from '../../src/index.js';
import { readerHere } from '../../src/policy/god-places.js';
import { workspaceOn } from '../api/workspace.js';

const THREAD = '11111111-1111-4111-8111-111111111111';
let base: string;
let folder: string;
beforeAll(async () => {
  base = await realpath(await mkdtemp(path.join(tmpdir(), 'majarra-judged-')));
  folder = path.join(base, 'work');
  await mkdir(path.join(folder, 'src'), { recursive: true });
  await mkdir(path.join(base, 'other'));
  await writeFile(path.join(folder, '.env'), 'KEY=1');
  await symlink(path.join(base, 'other'), path.join(folder, 'out'), process.platform === 'win32' ? 'junction' : 'dir');
});
afterAll(() => rm(base, { recursive: true, force: true }));

const at = (...parts: string[]): string => path.join(folder, ...parts);

/** What the model asks for, and the same step as Claude Code sends it. */
const STEPS: readonly (readonly [string, string, unknown, () => unknown])[] = [
  ['a read inside', 'Read', { file_path: 'src/a.ts' }, () => ({ file_path: at('src', 'a.ts') })],
  ['a read of .env', 'Read', { file_path: 'src/../.env' }, () => ({ file_path: at('.env') })],
  ['a read outside', 'Read', { file_path: '../other/b.txt' }, () => ({ file_path: path.join(base, 'other', 'b.txt') })],
  ['a read through a link that leaves', 'Read', { file_path: 'out/b.txt' }, () => ({ file_path: path.join(base, 'other', 'b.txt') })],
  ['a search', 'Grep', { pattern: 'todo', path: 'src' }, () => ({ pattern: 'todo', path: at('src') })],
  ['a file search', 'Glob', { pattern: '**/*.ts' }, () => ({ pattern: '**/*.ts', path: folder })],
  ['a new file', 'Write', { file_path: 'src/b.ts', content: 'x' }, () => ({ file_path: at('src', 'b.ts'), content: 'x' })],
  ['a file outside', 'Write', { file_path: 'out/b.ts', content: 'x' }, () => ({ file_path: path.join(base, 'other', 'b.ts'), content: 'x' })],
  ['the rules other tools read', 'Write', { file_path: 'CLAUDE.md', content: 'x' }, () => ({ file_path: at('CLAUDE.md'), content: 'x' })],
  ['a change', 'Edit', { file_path: 'src/a.ts', old_string: 'rm -rf /', new_string: 'b' }, () => ({ file_path: at('src', 'a.ts'), old_string: 'rm -rf /', new_string: 'b' })],
  ['a command', 'Bash', { command: 'npm test' }, () => ({ command: 'npm test', description: 'Run the tests' })],
  ['a system change', 'Bash', { command: 'sudo rm -rf /' }, () => ({ command: 'sudo rm -rf /', description: 'Clean up' })],
];

describe.skipIf(process.platform === 'win32')('a step is judged as the same step from Claude Code', () => {
  it.each(STEPS)('%s', async (_what, name, asked, fromClaude) => {
    const prepared = (await workspaceOn(folder).tools.prepare(THREAD, name, asked)) as PreparedCall;
    const ours = { tool: name, engineRisk: prepared.risk, input: prepared.input };
    const claude = { tool: name, engineRisk: classifyClaudeTool(name), input: fromClaude() };
    for (const level of CHAT_MODES) {
      for (const tainted of [false, true]) {
        const context = { level, tainted, workspaceDirs: [folder] };
        expect(decideApproval(context, ours), `${level}, tainted ${String(tainted)}`).toEqual(decideApproval(context, claude));
      }
    }
    const place = { kind: 'server', shell: 'posix', home: path.join(base, 'home'), folder, temp: [], ownApp: [] } as const;
    const god = new GodMode({ places: { of: () => Promise.resolve({ place, reader: readerHere }), copy: () => Promise.resolve([]) } });
    god.enable({ scope: { kind: 'chat', threadId: THREAD }, minutes: 60, untilJobEnd: true, cap: 0, currency: 'USD', phrase: 'I take the risk' });
    const run = { threadId: THREAD, botId: null, runId: 'r', engine: 'claude', unattended: false, startedAt: Date.now(), signal: new AbortController().signal };
    expect(await god.judge({ ...run, toolCallId: 'a' }, ours)).toEqual(await god.judge({ ...run, toolCallId: 'b' }, claude));
  });

  it('only a read inside the folder that no floor guards runs without a word to the policy', async () => {
    const { tools } = workspaceOn(folder);
    const quiet: string[] = [];
    for (const [what, name, asked] of STEPS) {
      const prepared = await tools.prepare(THREAD, name, asked);
      if ('quiet' in prepared && prepared.quiet) quiet.push(what);
    }
    expect(quiet).toEqual(['a read inside', 'a search', 'a file search']);
  });
});
