import type { HistoryTurn } from './types.js';

/**
 * Character budget for the "conversation so far" block a new engine process gets when it
 * takes over a thread that already has messages (ADR 0001 §6). P2-B4 replaces this with the
 * running summary.
 */
export const RECOVERY_BUDGET_CHARS = 24_000;

const LABEL: Record<HistoryTurn['role'], string> = { user: 'User', assistant: 'Assistant' };

/**
 * One user message for the first turn of a fresh process: the earlier turns (oldest dropped
 * first to fit `budget`), then the new text. With no usable history it is the new text alone.
 */
export function buildRecoveryPrompt(
  history: readonly HistoryTurn[],
  text: string,
  budget: number = RECOVERY_BUDGET_CHARS,
): string {
  const turns = history.filter((t) => t.text.length > 0);
  if (turns.length === 0) return text;

  const kept: string[] = [];
  let used = 0;
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const turn = turns[i] as HistoryTurn;
    const label = `${LABEL[turn.role]}: `;
    const entry = `${label}${turn.text}`;
    if (used + entry.length <= budget) {
      kept.unshift(entry);
      used += entry.length;
      continue;
    }
    // The newest turn alone is over budget: keep its tail, the part closest to now.
    if (kept.length === 0) kept.unshift(`${label}…${turn.text.slice(-Math.max(0, budget - label.length - 1))}`);
    break;
  }
  const omitted = turns.length - kept.length;
  const lines = [
    '<conversation_so_far>',
    'Earlier messages in this conversation, for context:',
    ...(omitted > 0 ? [`(${omitted} earlier messages omitted)`] : []),
    ...kept,
    '</conversation_so_far>',
  ];
  return `${lines.join('\n')}\n\n${text}`;
}
