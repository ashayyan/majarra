import path from 'node:path';
import { searchDirs, type ResolveClaudeDeps } from '../claude/resolve-claude.js';
import { enginePolicy } from '../engine-policy.js';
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

export interface AcpBotEngineOptions extends Omit<AcpEngineOptions, 'id' | 'command' | 'args'> {
  /** How to look for the installed CLI (systemResolveDeps in main). */
  readonly resolveDeps: Pick<ResolveClaudeDeps, 'platform' | 'env' | 'homedir' | 'isFile'>;
}

/**
 * The adapter for a bot engine backed by an ACP agent (D26: `copilot` → GitHub Copilot CLI).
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
  const launch =
    resolveAcpLaunch(agent, resolveDeps) ??
    acpLaunchCandidates(agent, resolveDeps.platform as AcpPlatform).find((l) => l.via === 'installed');
  if (!launch) throw new Error(`No launch for ACP agent ${agent.id}`);
  return new AcpEngine({ ...rest, id: engine, command: launch.command, args: launch.args });
}
