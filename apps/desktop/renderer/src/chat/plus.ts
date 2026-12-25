import { translate } from '../i18n';
import type { PlusContext, PlusEntry } from './PlusMenu';

/** What saved prompts add to the composer's plus menu. */
export const promptPlus = ({ openPrompts }: PlusContext): PlusEntry[] => [
  { id: 'prompts', icon: 'prompt', label: translate('chatPrompts'), hint: translate('chatPromptsHint'), run: openPrompts },
];
