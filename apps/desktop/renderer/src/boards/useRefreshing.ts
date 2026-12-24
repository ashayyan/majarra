import { useEffect, useEffectEvent, useMemo, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { readRunEvent } from '../chat/api';
import { refreshTiles, type Board, type Refreshed } from './api';

export interface Refreshing {
  threadId: string;
  /** The bot asks something first, and waits for the person. */
  waits: boolean;
}
interface Asked extends Refreshing {
  rev: number;
}

const revOf = (board: Board | null | undefined, tileId: string): number | undefined => board?.tiles.find((x) => x.id === tileId)?.contentRev;

/**
 * The tiles a bot gets new data for right now. A tile is done when its content changes, or when the
 * bot's turn ends; `onNothing` gets those whose turn ended with nothing new.
 */
export function useRefreshing(bridge: MajarraBridge, board: Board | null, reload: () => Promise<Board | null | undefined>, onNothing: (tileIds: string[], threadId: string) => void) {
  const [asked, setAsked] = useState<ReadonlyMap<string, Asked>>(new Map());
  const running = useMemo(() => new Map([...asked].filter(([id, run]) => revOf(board, id) === run.rev)), [asked, board]);

  const onEvent = useEffectEvent((raw: unknown) => {
    const read = readRunEvent(raw);
    if (!read) return;
    const mine = [...running].filter(([, run]) => run.threadId === read.threadId);
    if (mine.length === 0) return;
    const { type } = read.event;
    if (type !== 'result' && type !== 'error') {
      const waits = type === 'approval_request';
      if (mine.some(([, run]) => run.waits !== waits)) setAsked((now) => new Map([...now].map(([id, run]) => [id, run.threadId === read.threadId ? { ...run, waits } : run])));
      return;
    }
    // What it saved last may still be on its way here.
    void reload().then((latest) => {
      setAsked((now) => new Map([...now].filter(([, run]) => run.threadId !== read.threadId)));
      const nothing = mine.filter(([id, run]) => revOf(latest, id) === run.rev).map(([id]) => id);
      if (nothing.length > 0) onNothing(nothing, read.threadId);
    });
  });
  useEffect(() => bridge.onRunEvent?.((raw: unknown) => onEvent(raw)), [bridge]);

  const refresh = async (tileIds: string[]): Promise<Refreshed | null> => {
    const answer = await refreshTiles(bridge, tileIds);
    if (answer && answer.started.length > 0) {
      setAsked((now) => new Map([...now, ...answer.started.map(({ tileId, threadId }) => [tileId, { threadId, waits: false, rev: revOf(board, tileId) ?? 0 }] as const)]));
    }
    return answer;
  };
  return { running, refresh };
}
