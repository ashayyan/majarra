import { installedAcpEngines, resolveClaudeCommand, resolveCliCommand, type systemResolveDeps } from '@majarra/core';
import { isApiEngine } from '@majarra/shared';
import type { ApiProvidersForIpc } from './api-providers.js';

export interface EngineReadyDeps {
  readonly resolveDeps: () => ReturnType<typeof systemResolveDeps>;
  readonly providers: Pick<ApiProvidersForIpc, 'get'>;
  /** Devin's own token is saved. */
  readonly devin: () => boolean;
}

/**
 * Whether a chat can be put on an engine now: its program is on this PC, its key is saved, or it is
 * a model server that needs none. Only files are looked up: nothing is started or asked, so a
 * sign-in that ran out is found out by the first message.
 */
export function createEngineReady(deps: EngineReadyDeps): (engine: string) => Promise<boolean> {
  return async (engine) => {
    if (engine === 'devin') return deps.devin();
    if (isApiEngine(engine)) return deps.providers.get().providers.some((p) => p.id === engine && (p.place === 'local' || p.hasKey));
    const files = deps.resolveDeps();
    if (engine === 'claude') return resolveClaudeCommand(files) !== null;
    if (engine === 'codex') return resolveCliCommand('codex', files) !== null;
    return installedAcpEngines(files).includes(engine);
  };
}
