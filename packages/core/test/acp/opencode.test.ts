/**
 * P3-B6: OpenCode as a bot engine and a backup, over its documented ACP mode (`opencode acp`,
 * opencode.ai/docs/acp). Found only when the person installed it (PATH, never npx or a download),
 * never signed in or read here (AC5), chat only (its runs may use the person's ChatGPT or Claude
 * plan sign-in, whose terms do not allow unattended use), and its usage counted like any engine's.
 */
import type { EngineDetectResult, EngineEvent } from '@majarra/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAcpBotEngine, installedAcpEngines, resolveAcpLaunch } from '../../src/engines/acp/bot-engine.js';
import { acpLaunchCandidates, findAcpAgent } from '../../src/engines/acp/agents.js';
import { ACP_BOT_ENGINES, checkEngineUse, enginePolicy } from '../../src/engines/engine-policy.js';
import { EngineRouter } from '../../src/engines/engine-router.js';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';
import { closeFakeAcpEngines, fakeAcpEngine } from './fake-acp.js';

const deps = (platform: NodeJS.Platform, PATH: string, files: string[]) => ({
  platform,
  env: platform === 'win32' ? { Path: PATH, USERPROFILE: 'C:\\Users\\a' } : { PATH },
  homedir: platform === 'win32' ? 'C:\\Users\\a' : '/home/a',
  isFile: (f: string) => files.includes(f),
});

/** A Claude that fails before answering, so the backup takes the turn. */
function failingClaude(code: 'AUTH_REQUIRED' | 'ENGINE_CRASHED'): EngineAdapter {
  return {
    id: 'claude',
    detect: async (): Promise<EngineDetectResult> => ({ state: 'ready' }),
    async *start(request: EngineRunRequest) {
      yield { runId: request.runId, seq: 0, type: 'error', code, message: 'no', retryable: true } as EngineEvent;
    },
    send: async () => undefined,
  };
}

function answeringClaude(): EngineAdapter & { requests: EngineRunRequest[] } {
  const requests: EngineRunRequest[] = [];
  return {
    id: 'claude',
    requests,
    detect: async (): Promise<EngineDetectResult> => ({ state: 'ready' }),
    async *start(request: EngineRunRequest) {
      requests.push(request);
      yield { runId: request.runId, seq: 0, type: 'text_delta', text: 'from claude' } as EngineEvent;
      yield { runId: request.runId, seq: 1, type: 'result', status: 'completed' } as EngineEvent;
    },
    send: async () => undefined,
  };
}

async function drain(stream: AsyncIterable<EngineEvent>): Promise<EngineEvent[]> {
  const out: EngineEvent[] = [];
  for await (const e of stream) out.push(e);
  return out;
}

afterEach(async () => {
  await closeFakeAcpEngines();
});

describe('P3-B6 OpenCode agent row', () => {
  it('starts the installed `opencode acp` on every OS, with no npx fallback', () => {
    const agent = findAcpAgent('opencode');
    expect(agent).toBeDefined();
    if (!agent) return;
    expect(acpLaunchCandidates(agent, 'linux')).toEqual([{ command: 'opencode', args: ['acp'], via: 'installed' }]);
    expect(acpLaunchCandidates(agent, 'darwin')).toEqual([{ command: 'opencode', args: ['acp'], via: 'installed' }]);
    expect(acpLaunchCandidates(agent, 'win32')).toEqual([{ command: 'opencode.exe', args: ['acp'], via: 'installed' }]);
    expect(agent.docsUrl).toBe('https://opencode.ai/docs/acp');
  });

  it('is terms-checked with a dated row, for chat only, with no model limit of its own', () => {
    expect(findAcpAgent('opencode')).toMatchObject({ termsChecked: true, termsCheckedOn: '2026-12-12', allowUnattended: false, allowedModels: null });
  });

  it('is the `opencode` bot engine: allowed in chat, refused for routines', () => {
    expect(ACP_BOT_ENGINES['opencode']).toBe('opencode');
    expect(enginePolicy('opencode')).toMatchObject({ acpAgentId: 'opencode', termsChecked: true, allowUnattended: false });
    expect(checkEngineUse('opencode', {})).toBeNull();
    expect(checkEngineUse('opencode', { model: 'anthropic/claude-sonnet-4-5' })).toBeNull();
    expect(checkEngineUse('opencode', { unattended: true })).toBe('ENGINE_NOT_UNATTENDED');
  });
});

describe('P3-B6 finding OpenCode', () => {
  it('finds the installed binary on PATH: opencode.exe on Windows, opencode elsewhere', () => {
    const agent = findAcpAgent('opencode');
    if (!agent) throw new Error('missing agent');
    expect(resolveAcpLaunch(agent, deps('linux', '/usr/bin:/home/a/.opencode/bin', ['/home/a/.opencode/bin/opencode']))).toEqual({
      command: '/home/a/.opencode/bin/opencode',
      args: ['acp'],
      via: 'installed',
    });
    expect(resolveAcpLaunch(agent, deps('win32', 'C:\\Windows;C:\\tools', ['C:\\tools\\opencode.exe']))?.command).toBe('C:\\tools\\opencode.exe');
    expect(resolveAcpLaunch(agent, deps('linux', '/usr/bin', []))).toBeNull();
  });

  it('lists the ACP bot engines whose CLI is on PATH, and nothing that is not installed', () => {
    expect(installedAcpEngines(deps('linux', '/usr/bin', []))).toEqual([]);
    expect(installedAcpEngines(deps('linux', '/usr/bin', ['/usr/bin/opencode']))).toEqual(['opencode']);
    expect(installedAcpEngines(deps('linux', '/usr/bin:/n/bin', ['/usr/bin/opencode', '/n/bin/copilot']))).toEqual(['copilot', 'opencode']);
  });

  it('looks only at PATH entries: never runs the CLI or opens its files', () => {
    const isFile = vi.fn((f: string) => f === '/usr/bin/opencode');
    installedAcpEngines({ ...deps('linux', '/usr/bin', []), isFile });
    const bins = ['/opencode', '/copilot', '/agy', '/agy_acp_server', '/grok', '/cursor-agent', '/agent'];
    for (const [file] of isFile.mock.calls) expect(bins.some((b) => file.endsWith(b)), file).toBe(true);
  });

  it('builds the engine with id opencode', () => {
    expect(createAcpBotEngine('opencode', { resolveDeps: deps('linux', '/usr/bin', ['/usr/bin/opencode']), cwd: '/tmp' }).id).toBe('opencode');
  });
});

describe('P3-B6 OpenCode in the fallback chain', () => {
  it('a bot on OpenCode whose CLI is not installed hands the turn to its backup', async () => {
    const opencode = createAcpBotEngine('opencode', {
      // No opencode on PATH: the bare command fails to start, before any answer.
      resolveDeps: deps('linux', '/nonexistent-majarra-path', []),
      cwd: process.cwd(),
    });
    const claude = answeringClaude();
    const onFallback = vi.fn();
    const router = new EngineRouter({ defaultEngine: 'claude', engines: { claude, opencode }, onFallback });
    try {
      const events = await drain(
        router.start({ runId: 'r-oc1', threadId: 't-oc1', prompt: 'hi', engine: 'opencode', fallbacks: [{ engine: 'claude' }] }, new AbortController().signal),
      );
      expect(events.map((e) => e.type)).toEqual(['text_delta', 'result']);
      expect(onFallback).toHaveBeenCalledWith({ from: 'opencode', to: 'claude', code: 'ENGINE_CRASHED' });
    } finally {
      await opencode.closeAll();
    }
  });

  it('as a backup, OpenCode answers and its usage (tokens and the turn\'s cost) comes through', async () => {
    // The fake agent's `costed` turn has OpenCode's documented shape: a usage_update with the
    // session's running USD cost before the response, and per-prompt tokens on the response.
    const opencode = fakeAcpEngine({ id: 'opencode' });
    const onEngineSwitch = vi.fn();
    const router = new EngineRouter({ defaultEngine: 'claude', engines: { claude: failingClaude('AUTH_REQUIRED'), opencode } });
    const events = await drain(
      router.start(
        { runId: 'r-oc2', threadId: 't-oc2', prompt: 'costed', fallbacks: [{ engine: 'opencode' }], onEngineSwitch },
        new AbortController().signal,
      ),
    );
    expect(onEngineSwitch).toHaveBeenCalledWith('opencode', undefined, 'AUTH_REQUIRED');
    const usage = events.filter((e) => e.type === 'usage');
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({ inputTokens: 20, outputTokens: 10 });
    expect((usage[0] as { costUsd: number }).costUsd).toBeCloseTo(0.01, 6);
    expect(events.at(-1)).toMatchObject({ type: 'result' });
  });
});
