import type { ApiDialect } from './api-engine.js';
import { ANTHROPIC_MESSAGES_DIALECT } from './anthropic-messages.js';
import { OPENAI_CHAT_DIALECT } from './openai-compat.js';
import type { ProviderPlace } from './provider-url.js';

/**
 * The API providers Majarra knows how to reach (P3-B2 to P3-B5), for the model picker (P3-F1):
 * each one's own documented API address and the dialect it speaks. Gemini goes through Google's
 * own OpenAI-compatible endpoint, so it needs no dialect of its own. A provider not listed here
 * can still be added by its OpenAI-compatible address, under the same address rules.
 * The person picks the model; nothing here names one, since model lists change often.
 */
export interface ProviderPreset {
  readonly id: string;
  readonly label: string;
  readonly baseUrl: string;
  readonly place: ProviderPlace;
  readonly dialect: ApiDialect;
  /** Where the person makes a key, shown on the connect screen. Absent: no key (local). */
  readonly keyPage?: string;
  /**
   * The shape of this provider's keys, so main keeps only a key from the clipboard and never a
   * sentence copied by mistake. Absent: no key (local).
   */
  readonly keyShape?: RegExp;
}

export const PROVIDER_PRESETS: readonly ProviderPreset[] = Object.freeze([
  { id: 'anthropic', label: 'Anthropic', baseUrl: 'https://api.anthropic.com/v1', place: 'cloud', dialect: ANTHROPIC_MESSAGES_DIALECT, keyPage: 'https://console.anthropic.com/settings/keys', keyShape: /^sk-ant-[A-Za-z0-9_-]{20,250}$/ },
  { id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', place: 'cloud', dialect: OPENAI_CHAT_DIALECT, keyPage: 'https://platform.openai.com/api-keys', keyShape: /^sk-(?!ant-|or-)[A-Za-z0-9_-]{20,250}$/ },
  { id: 'gemini', label: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', place: 'cloud', dialect: OPENAI_CHAT_DIALECT, keyPage: 'https://aistudio.google.com/apikey', keyShape: /^AIza[A-Za-z0-9_-]{30,100}$/ },
  { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com', place: 'cloud', dialect: OPENAI_CHAT_DIALECT, keyPage: 'https://platform.deepseek.com/api_keys', keyShape: /^sk-[A-Za-z0-9]{20,100}$/ },
  { id: 'xai', label: 'xAI', baseUrl: 'https://api.x.ai/v1', place: 'cloud', dialect: OPENAI_CHAT_DIALECT, keyPage: 'https://console.x.ai', keyShape: /^xai-[A-Za-z0-9]{20,150}$/ },
  { id: 'mistral', label: 'Mistral', baseUrl: 'https://api.mistral.ai/v1', place: 'cloud', dialect: OPENAI_CHAT_DIALECT, keyPage: 'https://console.mistral.ai/api-keys', keyShape: /^[A-Za-z0-9]{24,64}$/ },
  { id: 'groq', label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', place: 'cloud', dialect: OPENAI_CHAT_DIALECT, keyPage: 'https://console.groq.com/keys', keyShape: /^gsk_[A-Za-z0-9]{20,100}$/ },
  { id: 'openrouter', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', place: 'cloud', dialect: OPENAI_CHAT_DIALECT, keyPage: 'https://openrouter.ai/settings/keys', keyShape: /^sk-or-[A-Za-z0-9_-]{20,150}$/ },
  { id: 'ollama', label: 'Ollama (this PC)', baseUrl: 'http://127.0.0.1:11434/v1', place: 'local', dialect: OPENAI_CHAT_DIALECT },
  { id: 'lmstudio', label: 'LM Studio (this PC)', baseUrl: 'http://127.0.0.1:1234/v1', place: 'local', dialect: OPENAI_CHAT_DIALECT },
] satisfies ProviderPreset[]);

export function providerPreset(id: string): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find((p) => p.id === id);
}

/** Whether text is a key of this provider's shape. False for a provider that takes no key. */
export function isProviderKey(id: string, text: string): boolean {
  const shape = providerPreset(id)?.keyShape;
  return shape !== undefined && shape.test(text);
}
