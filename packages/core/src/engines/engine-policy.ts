import { API_ENGINES } from '@majarra/shared';
import { findAcpAgent } from './acp/agents.js';

/**
 * What each bot engine may do (P3-B9, D24): whether its terms were checked (so a bot may use it at
 * all), whether routines and other unattended runs may use it, and which models a third-party app
 * may pick on it. ACP engines take these from their agent row in `acp/agents.ts`; the native
 * engines are listed here.
 */
export interface EnginePolicy {
  readonly engine: string;
  /** The ACP agent behind this engine; null for a native engine (Claude, Codex). */
  readonly acpAgentId: string | null;
  readonly termsChecked: boolean;
  readonly allowUnattended: boolean;
  /** Model ids (`*` wildcard) a bot may pick; null = no extra limit. */
  readonly allowedModels: readonly string[] | null;
  /** Where the model comes from: any id, one of those the agent offers when it runs, or no choice at all. */
  readonly modelChoice: 'any' | 'agent' | 'none';
}

/**
 * Bot engine id → ACP agent id (BOT_ENGINES in shared/bot.ts). P3-B6: `opencode` is OpenCode's
 * `opencode acp`. Subscriptions (owner, 2026-12-19): Google Antigravity, Grok Build and Cursor.
 */
export const ACP_BOT_ENGINES: Readonly<Record<string, string>> = Object.freeze({
  copilot: 'github-copilot-cli',
  opencode: 'opencode',
  antigravity: 'antigravity',
  grok: 'grok-build',
  cursor: 'cursor',
});

const NATIVE: Readonly<Record<string, EnginePolicy>> = Object.freeze({
  // The engine Majarra was built on: chat and routines. D28 still asks Anthropic before release.
  claude: { engine: 'claude', acpAgentId: null, termsChecked: true, allowUnattended: true, allowedModels: null, modelChoice: 'any' },
  // The person's own Codex CLI, signed in by them (RESEARCH 1.2): OpenAI allows ChatGPT sign-in in
  // local apps, never in a hosted or commercial service, so the desktop app may drive it and a
  // hosted runtime must use API keys. Chat only until that is confirmed for scheduled runs.
  codex: { engine: 'codex', acpAgentId: null, termsChecked: true, allowUnattended: false, allowedModels: null, modelChoice: 'any' },
  // Devin in Cognition's cloud through its API v3 with the person's own token (RESEARCH 1.4c,
  // 2026-12-17). Chat only: a routine would start Devin sessions, billed in ACUs, with nobody there.
  // That API takes no model.
  devin: { engine: 'devin', acpAgentId: null, termsChecked: true, allowUnattended: false, allowedModels: null, modelChoice: 'none' },
  // P3-F1: a model's own API with the person's own key, paid per token under the provider's API
  // terms, which allow automated use; or a model server on this PC. Spend counts toward budgets.
  ...Object.fromEntries(
    API_ENGINES.map((engine) => [engine, { engine, acpAgentId: null, termsChecked: true, allowUnattended: true, allowedModels: null, modelChoice: 'any' as const }]),
  ),
});

export function enginePolicy(engine: string): EnginePolicy | undefined {
  const native = NATIVE[engine];
  if (native) return native;
  const agentId = ACP_BOT_ENGINES[engine];
  const agent = agentId === undefined ? undefined : findAcpAgent(agentId);
  if (!agent) return undefined;
  return {
    engine,
    acpAgentId: agent.id,
    termsChecked: agent.termsChecked,
    allowUnattended: agent.allowUnattended,
    allowedModels: agent.allowedModels,
    modelChoice: 'agent',
  };
}

/**
 * Whether a run on this engine spends a subscription's limits rather than money (owner,
 * 2026-12-19: "by subscription it's only limits you consume, not real money"). Every known
 * engine that is not a model API with the person's key: the person's own signed-in CLI (Claude
 * Code, Codex, Copilot, OpenCode, Antigravity, Grok Build, Cursor) or Devin's plan. Such runs are
 * held to the account's limit percent and the plan's headroom, never to the daily money caps.
 */
export function isSubscriptionEngine(engine: string): boolean {
  return enginePolicy(engine) !== undefined && !(API_ENGINES as readonly string[]).includes(engine);
}

/**
 * Whether Majarra can hold this engine to reading (`access` on a turn): Claude Code by its tool
 * list, Codex by its own sandbox, a model behind an API because every tool it has is ours. An ACP
 * agent or Devin has tools of its own that it may run without asking, so it is never given a plan
 * or a side question.
 */
export function holdsAccess(engine: string): boolean {
  return engine === 'claude' || engine === 'codex' || (API_ENGINES as readonly string[]).includes(engine);
}

/** Every subscription engine id, for SQL that leaves their runs out of money caps. */
export function subscriptionEngines(): string[] {
  return [...Object.keys(NATIVE), ...Object.keys(ACP_BOT_ENGINES)].filter(isSubscriptionEngine);
}

/** True when `model` matches one of the patterns (`*` = any run of characters), or there is no list. */
export function modelAllowed(patterns: readonly string[] | null, model: string): boolean {
  if (patterns === null) return true;
  return patterns.some((p) => {
    const re = new RegExp(`^${p.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
    return re.test(model);
  });
}

export type EngineUseRefusal = 'ENGINE_UNKNOWN' | 'ENGINE_TERMS_NOT_CHECKED' | 'ENGINE_NOT_UNATTENDED' | 'ENGINE_MODEL_NOT_ALLOWED';

/** Why this use of an engine is refused, or null when it is allowed. */
export function checkEngineUse(
  engine: string,
  use: { readonly unattended?: boolean; readonly model?: string | null },
): EngineUseRefusal | null {
  const policy = enginePolicy(engine);
  if (!policy) return 'ENGINE_UNKNOWN';
  if (!policy.termsChecked) return 'ENGINE_TERMS_NOT_CHECKED';
  if (use.unattended === true && !policy.allowUnattended) return 'ENGINE_NOT_UNATTENDED';
  if (use.model != null && !modelAllowed(policy.allowedModels, use.model)) return 'ENGINE_MODEL_NOT_ALLOWED';
  return null;
}
