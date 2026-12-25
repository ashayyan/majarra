import path from 'node:path';
import { searchDirs, type ResolveClaudeDeps } from '../claude/resolve-claude.js';
import { ACP_BOT_ENGINES, enginePolicy } from '../engine-policy.js';
import { AcpEngine, type AcpEngineOptions } from './acp-engine.js';
import { acpLaunchCandidates, findAcpAgent, type AcpAgentSpec, type AcpLaunch, type AcpPlatform } from './agents.js';

/**
 * The installed CLI for an ACP agent, as a full path found on PATH (the first `installed`
 * candidate that exists), else null. Reads only PATH entries; never the CLI's config or
 * credentials (AC5). The npx candidates are never picked here: Majarra does not download an
 * agent on its own, the person installs it.
 */
export function resolveAcpLaunch(agent: AcpAgentSpec, deps: Pick<ResolveClaudeDeps, 'platform' | 'env' | 'homedir' | 'isFile'>): AcpLaunch | null {
  const platform = deps.platform as AcpPlatform;
  const p = deps.platform === 'win32' ? path.win32 : path.posix;
  const dirs = searchDirs({ ...deps, readText: () => null });
  for (const launch of acpLaunchCandidates(agent, platform)) {
    if (launch.via !== 'installed') continue;
    for (const dir of dirs) {
      const file = p.join(dir, launch.command);
      if (deps.isFile(file)) return { ...launch, command: file };
    }
  }
  return null;
}

/**
 * P3-B6: the ACP bot engines whose CLI is installed (found on PATH as `resolveAcpLaunch` finds it),
 * in ACP_BOT_ENGINES order. Only file checks on PATH entries: the CLI is never started and its own
 * files (auth, config) are never opened. Engines whose terms are not checked are never listed.
 */
export function installedAcpEngines(deps: Pick<ResolveClaudeDeps, 'platform' | 'env' | 'homedir' | 'isFile'>): string[] {
  return Object.keys(ACP_BOT_ENGINES).filter((engine) => {
    const policy = enginePolicy(engine);
    const agent = policy?.acpAgentId && policy.termsChecked ? findAcpAgent(policy.acpAgentId) : undefined;
    return agent !== undefined && resolveAcpLaunch(agent, deps) !== null;
  });
}

export interface AcpBotEngineOptions extends Omit<AcpEngineOptions, 'id' | 'command' | 'args' | 'allowedModels'> {
  /** How to look for the installed CLI (systemResolveDeps in main). */
  readonly resolveDeps: Pick<ResolveClaudeDeps, 'platform' | 'env' | 'homedir' | 'isFile'>;
}

/**
 * The adapter for a bot engine backed by an ACP agent (D26: `copilot` → GitHub Copilot CLI;
 * P3-B6: `opencode` → `opencode acp`).
 * Refuses an engine whose terms are not checked (D24). When the CLI is not on PATH it still
 * builds, with the bare command: the first turn then fails to start the agent and says so
 * (detect: not_installed), and a later turn finds it once the person has installed it.
 */
export function createAcpBotEngine(engine: string, options: AcpBotEngineOptions): AcpEngine {
  const policy = enginePolicy(engine);
  if (!policy?.acpAgentId || !policy.termsChecked) throw new Error(`Engine ${engine} is not an enabled ACP engine`);
  const agent = findAcpAgent(policy.acpAgentId);
  if (!agent) throw new Error(`No ACP agent ${policy.acpAgentId}`);
  const { resolveDeps, ...rest } = options;
  // On another machine (2026-12-19) the agent is a Linux install there, by its plain name.
  const launch = options.launcher
    ? acpLaunchCandidates(agent, 'linux').find((l) => l.via === 'installed')
    : (resolveAcpLaunch(agent, resolveDeps) ?? acpLaunchCandidates(agent, resolveDeps.platform as AcpPlatform).find((l) => l.via === 'installed'));
  if (!launch) throw new Error(`No launch for ACP agent ${agent.id}`);
  return new AcpEngine({ ...rest, id: engine, command: launch.command, args: launch.args, allowedModels: policy.allowedModels });
}
