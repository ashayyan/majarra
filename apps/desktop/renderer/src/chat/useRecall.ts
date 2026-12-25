import { useRef, type KeyboardEvent } from 'react';
import type { ChatMessage } from './chatState';
import { botTurn, ownWords } from './chatText';

/**
 * Up in an empty box brings back this chat's last messages one by one, and Down goes back. In a box
 * that holds words of its own both keys only move the cursor. The function says true when it used the key.
 */
export function useRecall({ messages, draft, setDraft }: { messages: readonly ChatMessage[]; draft: string; setDraft: (text: string) => void }): (e: KeyboardEvent<HTMLTextAreaElement>) => boolean {
  /** What this put in the box, and how far back it is. */
  const shown = useRef<{ text: string; back: number } | null>(null);
  return (e) => {
    if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing) return false;
    const box = e.currentTarget;
    const now = draft !== '' && shown.current?.text === draft ? shown.current : null;
    // Inside a longer message of several lines the keys still walk its lines.
    if (draft !== '' && (now === null || box.selectionStart !== draft.length || box.selectionEnd !== draft.length)) return false;
    const said = messages.filter((m) => m.role === 'user' && !m.steering && !m.fromBot && botTurn(m.text) === null).map((m) => ownWords(m.text).words);
    const past = said.filter((text, i) => text !== said[i + 1]).reverse();
    const back = (now?.back ?? -1) + (e.key === 'ArrowUp' ? 1 : -1);
    if (back >= past.length || (now === null && back < 0)) return now !== null;
    e.preventDefault();
    const text = past[back] ?? '';
    shown.current = text === '' ? null : { text, back };
    setDraft(text);
    return true;
  };
}
