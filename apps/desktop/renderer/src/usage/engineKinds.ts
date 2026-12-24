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

export type Payer = 'key' | 'plan' | 'local';

/**
 * Who pays for a run. As in main's own rule, every engine that is neither a key's nor this PC's
 * runs on a plan, OpenCode and Devin too: a cost such a tool reports is not a bill.
 */
export function payerOf(engine: string): Payer {
  if (LOCAL_ENGINES.includes(engine)) return 'local';
  return KEYED_ENGINES.includes(engine) ? 'key' : 'plan';
}
