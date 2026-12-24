import type { BridgeTools } from '../../mcp/mcp-bridge.js';
import type { WorkspaceTools } from '../../workspace-tools/workspace-tools.js';
import { ApiEngine, type ApiProvider } from './api-engine.js';
import { providerPreset } from './providers.js';

export interface ApiBotEngineOptions {
  /** Majarra's own bridge tools. Absent: none. */
  readonly tools?: BridgeTools;
  /** Files and commands in the chat's folder. Absent: none. */
  readonly workspace?: WorkspaceTools;
  /** The key from the vault, or null when none is saved. Never asked of a local server. */
  readonly apiKey: () => Promise<string | null>;
  /** The model picked in Settings, read at each run so a change takes effect at once; empty for none. */
  readonly model: () => string;
  readonly fetch?: typeof globalThis.fetch;
}

/**
 * A bot engine for one provider preset (P3-F1): its documented address and dialect, the person's
 * key from the vault, and the model they picked. A cloud API is billed at list price per token,
 * counted as an estimate; a model server on this PC costs nothing.
 */
export function createApiBotEngine(id: string, options: ApiBotEngineOptions): ApiEngine {
  const preset = providerPreset(id);
  if (!preset) throw new Error(`No API provider "${id}"`);
  const provider: ApiProvider = {
    id: preset.id,
    baseUrl: preset.baseUrl,
    place: preset.place,
    ...(preset.keyShape !== undefined && { apiKey: options.apiKey }),
    get defaultModel() {
      return options.model();
    },
    billing: preset.place === 'local' ? 'free' : 'list_price',
  };
  return new ApiEngine({
    id: preset.id,
    provider,
    dialect: preset.dialect,
    ...(options.tools !== undefined && { tools: options.tools }),
    ...(options.workspace !== undefined && { workspace: options.workspace }),
    ...(options.fetch !== undefined && { fetch: options.fetch }),
  });
}
