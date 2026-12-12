/**
 * Model APIs over the bridge (P3-F1). Every answer is read field by field; calls never throw: the
 * screen gets a value or a code (main's API_PROVIDER_*, NOT_IMPLEMENTED…, or UNAVAILABLE /
 * BAD_RESPONSE here). No call sends or receives a key: Paste has main read the clipboard.
 */
import { API_ENGINE_IDS, API_PROVIDER_HEALTH, type ApiEngineId, type ApiProviderHealth, type ApiProviderView, type MajarraBridge } from '../bridge';

export type ModelApiResult<T> = { ok: true; value: T } | { ok: false; code: string };

/** Product names: the same in every language. */
export const API_ENGINE_NAME: Readonly<Record<ApiEngineId, string>> = {
  anthropic: 'Anthropic API',
  openai: 'OpenAI API',
  gemini: 'Gemini API',
  deepseek: 'DeepSeek API',
  xai: 'xAI API',
  mistral: 'Mistral API',
  groq: 'Groq',
  openrouter: 'OpenRouter',
  ollama: 'Ollama',
  lmstudio: 'LM Studio',
};

const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:\-[\]/]{0,99}$/;
export const isApiModelId = (v: string): boolean => MODEL_ID.test(v);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);

export function readApiProviders(raw: unknown): ApiProviderView[] | null {
  if (!isRecord(raw) || !Array.isArray(raw.providers)) return null;
  const out: ApiProviderView[] = [];
  for (const p of raw.providers) {
    if (!isRecord(p)) return null;
    const { id, place, hasKey, model } = p;
    if (!oneOf(API_ENGINE_IDS, id) || (place !== 'cloud' && place !== 'local') || typeof hasKey !== 'boolean') return null;
    if (typeof model !== 'string' || (model !== '' && !isApiModelId(model))) return null;
    if (out.some((x) => x.id === id)) return null;
    out.push({ id, place, hasKey, model });
  }
  return out;
}

async function answerOf(run: () => Promise<unknown>): Promise<ModelApiResult<unknown>> {
  let answer: unknown;
  try {
    answer = await run();
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(answer) || typeof answer.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!answer.ok) {
    const code = isRecord(answer.error) && typeof answer.error.code === 'string' ? answer.error.code : 'BAD_RESPONSE';
    return { ok: false, code };
  }
  return { ok: true, value: answer.data };
}

async function list(run: () => Promise<unknown>): Promise<ModelApiResult<ApiProviderView[]>> {
  const answer = await answerOf(run);
  if (!answer.ok) return answer;
  const value = readApiProviders(answer.value);
  return value === null ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, value };
}

export const getModelApis = (bridge: MajarraBridge) => list(() => bridge.invoke('apiProviders.get', {}));
export const pasteModelApiKey = (bridge: MajarraBridge, id: ApiEngineId) => list(() => bridge.invoke('apiProviders.pasteKey', { id }));
export const forgetModelApiKey = (bridge: MajarraBridge, id: ApiEngineId) => list(() => bridge.invoke('apiProviders.forget', { id }));
export const setModelApiModel = (bridge: MajarraBridge, id: ApiEngineId, model: string) =>
  list(() => bridge.invoke('apiProviders.setModel', { id, model }));

export async function checkModelApi(bridge: MajarraBridge, id: ApiEngineId): Promise<ModelApiResult<ApiProviderHealth>> {
  const answer = await answerOf(() => bridge.invoke('apiProviders.check', { id }));
  if (!answer.ok) return answer;
  const v = answer.value;
  if (!isRecord(v) || v.id !== id || !oneOf(API_PROVIDER_HEALTH, v.health)) return { ok: false, code: 'BAD_RESPONSE' };
  return { ok: true, value: v.health };
}
