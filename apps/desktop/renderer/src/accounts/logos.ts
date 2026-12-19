/**
 * Accounts (owner, 2026-12-17): each account card's logo, from Simple Icons (CC0-1.0, see
 * THIRD_PARTY_NOTICES.md), by the engine the account runs on. An engine Simple Icons does not
 * carry (OpenAI, Codex, Devin, Groq) gets a lettermark. The logos only name the company.
 */
import {
  siAnthropic,
  siClaude,
  siDeepseek,
  siCursor,
  siGithubcopilot,
  siGoogle,
  siGooglegemini,
  siLmstudio,
  siMistralai,
  siOllama,
  siOpenrouter,
  siX,
} from 'simple-icons';

export interface AccountLogo {
  readonly path: string;
  readonly hex: string;
}

export const ACCOUNT_LOGOS: Readonly<Record<string, AccountLogo>> = Object.freeze({
  claude: siClaude,
  anthropic: siAnthropic,
  copilot: siGithubcopilot,
  gemini: siGooglegemini,
  ollama: siOllama,
  lmstudio: siLmstudio,
  mistral: siMistralai,
  deepseek: siDeepseek,
  openrouter: siOpenrouter,
  xai: siX,
  antigravity: siGoogle,
  grok: siX,
  cursor: siCursor,
});

/** One or two letters for an engine with no logo, from its product name. */
export function accountLetters(name: string): string {
  const words = name.split(/\s+/).filter((w) => w.length > 0);
  return words.map((w) => w[0] ?? '').join('').slice(0, 2).toUpperCase();
}
