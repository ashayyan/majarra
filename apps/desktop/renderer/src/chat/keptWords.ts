import { useCallback, useEffect, useRef, useState } from 'react';
import type { MajarraBridge } from '../bridge';

/** What stood in the message box of a chat when the person looked at something else. */
interface KeptWords {
  readonly text: string;
  /** Main held these words back for a key: the notice comes back with them. */
  readonly held: boolean;
  /** They were to be a goal. */
  readonly goal: boolean;
  /** The message they are a new version of. */
  readonly editing: string | null;
}

/** While the app runs, and never on the disk: the words may hold a key. */
const KEPT = new WeakMap<MajarraBridge, Map<string, KeptWords>>();

function keep(bridge: MajarraBridge, threadId: string, words: KeptWords): void {
  const chats = KEPT.get(bridge) ?? new Map<string, KeptWords>();
  if (words.text.trim() === '') chats.delete(threadId);
  else chats.set(threadId, words);
  KEPT.set(bridge, chats);
}

/** Changes the words in the box. `held`: main sent them back because they hold a key. */
export type SetWords = (next: string | ((now: string) => string), held?: boolean) => void;

export interface BoxWords {
  draft: string;
  setDraft: SetWords;
  /** What was kept of this chat when it was opened. */
  before: KeptWords | null;
}

/** The words in the message box: those the person had not sent are there again when the chat is opened again. */
export function useBoxWords(bridge: MajarraBridge | null, threadId: string | null, initial: string | undefined): BoxWords {
  const [before] = useState(() => (bridge && threadId !== null && initial === undefined ? (KEPT.get(bridge)?.get(threadId) ?? null) : null));
  const [draft, setDraftNow] = useState(initial ?? before?.text ?? '');
  const chat = useRef(threadId);
  const alive = useRef(true);
  useEffect(() => {
    chat.current = threadId;
  }, [threadId]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const setDraft: SetWords = useCallback(
    (next, held = false) => {
      if (alive.current) return setDraftNow(next);
      // The person looks at something else, and main sent the words back: they wait here.
      if (!bridge || chat.current === null) return;
      const now = KEPT.get(bridge)?.get(chat.current);
      const text = typeof next === 'string' ? next : next(now?.text ?? '');
      if (text !== (now?.text ?? '')) keep(bridge, chat.current, { text, held, goal: false, editing: null });
    },
    [bridge],
  );
  return { draft, setDraft, before };
}

/** Keeps them, with what was going to be done with them. */
export function useKeepWords(bridge: MajarraBridge | null, threadId: string | null, { text, held, goal, editing }: KeptWords): void {
  useEffect(() => {
    if (bridge && threadId !== null) keep(bridge, threadId, { text, held, goal, editing });
  }, [bridge, threadId, text, held, goal, editing]);
}
