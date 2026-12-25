import { useEffect, useEffectEvent, useRef } from 'react';
import type { ChatState } from './chatState';

/** A message to bring on screen, found by a search. Each ask is an object of its own, so the same message can be asked for again. */
export interface Jump {
  messageId: string;
}

/** Messages read at a time on the way back to one that is not loaded yet; main gives no more in one page. */
const PAGE = 200;

interface JumpInput {
  jump: Jump | undefined;
  state: ChatState;
  loadOlder: (retry?: boolean, limit?: number) => void;
  /** Scrolls to the message and marks it. */
  toRow: (messageId: string) => void;
  /** The whole chat is read and the message is not in it. */
  onGone: () => void;
}

/** Brings the message a search found on screen, reading older pages up to it first, so the chat between it and now has no hole. */
export function useJumpTo({ jump, state, loadOlder, toRow, onGone }: JumpInput): void {
  const done = useRef<Jump | null>(null);
  const { load, messages, history } = state;
  const step = useEffectEvent(() => {
    if (!jump || done.current === jump || load !== 'ready') return;
    if (messages.some((m) => m.id === jump.messageId)) {
      done.current = jump;
      toRow(jump.messageId);
    } else if (!history.hasMore) {
      done.current = jump;
      onGone();
    } else loadOlder(false, PAGE);
  });
  useEffect(() => step(), [jump, load, messages, history]);
}
