/**
 * Who pays for a run on an engine. The owner's rule: runs on a plan show the plan's limits, and
 * only engines that run on the person's own API key show money.
 */

/** Engines whose model runs on this PC (cost 0, like core's local providers). */
export const LOCAL_ENGINES: readonly string[] = Object.freeze(['ollama', 'lmstudio']);
/** Engines that call a model's API with the person's key, billed per run. */
export const KEYED_ENGINES: readonly string[] = Object.freeze([
  'anthropic',
  'openai',
  'gemini',
  'deepseek',
  'xai',
  'mistral',
  'groq',
  'openrouter',
]);
/**
 * P3-B6: OpenCode may run on a key billed per run or on a plan sign-in, and Majarra can't tell
 * which. A cost it reports is a key's bill; a run with none has no price to show.
 */
export const MIXED_ENGINES: readonly string[] = Object.freeze(['opencode', 'devin']);

export type Payer = 'key' | 'plan' | 'local';

/** Who pays for a run; `costed` says whether the run reported a cost. */
export function payerOf(engine: string, costed: boolean): Payer {
  if (LOCAL_ENGINES.includes(engine)) return 'local';
  if (KEYED_ENGINES.includes(engine)) return 'key';
  return costed && MIXED_ENGINES.includes(engine) ? 'key' : 'plan';
}
