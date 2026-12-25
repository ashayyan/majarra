/** What a vendor's own tool gets of the environment Majarra runs in: its commands can print all of it. */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AcpEngine } from '../../src/engines/acp/acp-engine.js';
import { ClaudeAdapter } from '../../src/engines/claude/claude-adapter.js';
import { CodexEngine } from '../../src/engines/codex/codex-engine.js';
import { engineEnv } from '../../src/engines/engine-env.js';
import type { EngineAdapter } from '../../src/engines/types.js';

const KEYS = { RESEND_API_KEY: 'k1', AWS_SECRET_ACCESS_KEY: 'k2', MAJARRA_TEST_TOKEN: 'k3', GITHUB_TOKEN: 'k4', DATABASE_URL: 'k5', GEMINI_API_KEY: 'k6', NODE_OPTIONS: '' };

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'majarra-env-'));
  // Stands in for the vendor's program: it writes the environment it was given and ends.
  writeFileSync(path.join(dir, 'lists-env.mjs'), "import { writeFileSync } from 'node:fs'; writeFileSync(new URL('env.json', import.meta.url), JSON.stringify(process.env));");
  for (const [name, value] of Object.entries(KEYS)) vi.stubEnv(name, value);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

const program = (): string => path.join(dir, 'lists-env.mjs');
const env = { PROFILE_FOLDER: '/p' };
const ENGINES: [string, () => EngineAdapter][] = [
  ['Claude Code', () => new ClaudeAdapter({ command: process.execPath, commandPrefixArgs: [program()], mcpConfig: '{"mcpServers":{}}', tools: ['Read'], env })],
  ['Codex', () => new CodexEngine({ command: process.execPath, commandPrefixArgs: [program()], env })],
  ['an ACP agent', () => new AcpEngine({ id: 'copilot', command: process.execPath, args: [program()], env })],
];

describe('the environment of an engine', () => {
  it.each(ENGINES)('%s starts without the keys Majarra was started with', async (_name, make) => {
    const engine = make();
    for await (const event of engine.start({ runId: 'r', threadId: 't', prompt: 'x' }, new AbortController().signal)) if (event.type === 'error') break;
    await vi.waitFor(() => expect(existsSync(path.join(dir, 'env.json'))).toBe(true), 5_000);
    const got = JSON.parse(readFileSync(path.join(dir, 'env.json'), 'utf8')) as Record<string, string>;
    expect(Object.keys(got).filter((name) => name in KEYS)).toEqual([]);
    expect(got).toMatchObject({ PROFILE_FOLDER: '/p' });
    expect(Object.keys(got).map((n) => n.toUpperCase())).toContain('PATH');
  });

  it('gives each tool what it needs to work and its own settings, never another tool’s', () => {
    const all = { PATH: '/bin', HOME: '/home/me', BROWSER: 'firefox', ANTHROPIC_BASE_URL: 'a', CLAUDE_CODE_USE_BEDROCK: '1', AWS_PROFILE: 'work', CODEX_HOME: 'c', OPENAI_BASE_URL: 'o', XAI_X: 'x', CURSOR_X: 'u', COPILOT_X: 'p', ...KEYS };
    const names = (engine: string): string[] => Object.keys(engineEnv(engine, all, 'linux')).filter((n) => !['PATH', 'HOME', 'BROWSER'].includes(n));
    expect(names('claude')).toEqual(['ANTHROPIC_BASE_URL', 'CLAUDE_CODE_USE_BEDROCK', 'AWS_PROFILE']);
    expect(names('codex')).toEqual(['CODEX_HOME', 'OPENAI_BASE_URL']);
    expect(names('grok')).toEqual(['XAI_X']);
    expect(names('cursor')).toEqual(['CURSOR_X']);
    expect(names('copilot')).toEqual(['COPILOT_X']);
    expect(names('acp:anything')).toEqual([]);
    expect(names('constructor')).toEqual([]);
    expect(engineEnv('codex', all, 'linux')).toMatchObject({ PATH: '/bin', HOME: '/home/me', BROWSER: 'firefox' });
  });

  it('lets the tool through a proxy that needs a name and a password', () => {
    expect(engineEnv('codex', { HTTPS_PROXY: 'http://me:pw@proxy:8080' }, 'linux')).toEqual({ HTTPS_PROXY: 'http://me:pw@proxy:8080' });
  });

  it('on Windows keeps the names as they are written', () => {
    expect(engineEnv('claude', { Path: 'C:\\x', SystemRoot: 'C:\\Windows', CLAUDE_CODE_GIT_BASH_PATH: 'C:\\Git\\bash.exe', Stripe_Key: 'k' }, 'win32')).toEqual({ Path: 'C:\\x', SystemRoot: 'C:\\Windows', CLAUDE_CODE_GIT_BASH_PATH: 'C:\\Git\\bash.exe' });
  });
});
