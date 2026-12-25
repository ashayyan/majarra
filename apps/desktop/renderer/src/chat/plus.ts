import { translate } from '../i18n';
import type { PlusContext, PlusEntry } from './PlusMenu';

/** What saved prompts and the side chat add to the composer's plus menu. */
export const promptPlus = ({ threadId, roomId, openPrompts, openSide }: PlusContext): PlusEntry[] => [
  { id: 'prompts', icon: 'prompt', label: translate('chatPrompts'), hint: translate('chatPromptsHint'), run: openPrompts },
  ...(threadId !== null && roomId === null ? [{ id: 'side', icon: 'side' as const, label: translate('chatSideOpen'), hint: translate('chatSideHint'), run: openSide }] : []),
];
