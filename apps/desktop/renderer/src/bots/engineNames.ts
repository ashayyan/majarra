import type { BotEngineChoice } from '../bridge';
import { API_ENGINE_NAME } from '../connections/modelApi';

/** Product names: the same in every language. */
export const ENGINE_NAME: Readonly<Record<BotEngineChoice, string>> = {
  claude: 'Claude Code',
  codex: 'Codex',
  copilot: 'GitHub Copilot',
  opencode: 'OpenCode',
  devin: 'Devin',
  antigravity: 'Google Antigravity',
  grok: 'Grok Build',
  cursor: 'Cursor',
  ...API_ENGINE_NAME,
};

/** An engine's product name; an id this build does not know is shown as main sent it. */
export function engineName(id: string): string {
  return Object.hasOwn(ENGINE_NAME, id) ? ENGINE_NAME[id as BotEngineChoice] : id;
}
