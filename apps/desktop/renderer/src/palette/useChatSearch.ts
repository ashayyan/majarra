import { useEffect, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { searchChats, type ChatHit } from '../chat/essentialsApi';

/** Letters a search starts from. */
export const SEARCH_MIN = 2;
const WAIT_MS = 150;
const LIMIT = 20;
const NONE: readonly ChatHit[] = [];

export interface ChatSearch {
  hits: readonly ChatHit[];
  state: 'idle' | 'looking' | 'ready' | 'failed';
}

/**
 * The words of every chat, searched once the person rests a moment. An answer to words that are no
 * longer in the box is dropped; the hits of the words before stay up until the new ones are here.
 */
export function useChatSearch(bridge: MajarraBridge | null, query: string, archived = false): ChatSearch {
  const words = query.trim().slice(0, 200);
  const asks = bridge !== null && words.length >= SEARCH_MIN;
  const [answer, setAnswer] = useState<{ words: string; hits: readonly ChatHit[]; ok: boolean } | null>(null);
  useEffect(() => {
    if (!bridge || !asks) return;
    let live = true;
    const timer = setTimeout(() => {
      void searchChats(bridge, words, { archived, limit: LIMIT }).then((r) => {
        if (live) setAnswer({ words, hits: r.ok ? r.data : NONE, ok: r.ok });
      });
    }, WAIT_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [bridge, asks, words, archived]);
  if (!asks) return { hits: NONE, state: 'idle' };
  if (answer?.words !== words) return { hits: answer?.hits ?? NONE, state: 'looking' };
  return { hits: answer.hits, state: answer.ok ? 'ready' : 'failed' };
}
