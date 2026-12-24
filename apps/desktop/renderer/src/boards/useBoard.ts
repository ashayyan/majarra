import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import type { BridgeRequests, MajarraBridge } from '../bridge';
import type { BoardChange } from '../featureRequests';
import { boardStep, changeBoard, getBoard, onBoardChanged, type Board, type BoardAnswer, type BoardTile } from './api';

function changedTile(tile: BoardTile, change: BoardChange): BoardTile {
  switch (change.op) {
    case 'place':
      return { ...tile, place: change.place };
    case 'view':
      return { ...tile, view: change.view };
    case 'name':
      return { ...tile, name: change.name };
    case 'routine':
      return { ...tile, routineId: change.routineId };
    case 'content':
      // Once main has it, or something newer, there is nothing left to show ahead of time.
      return tile.contentRev === change.contentRev ? { ...tile, content: change.content, contentRev: change.contentRev + 1, changedBy: 'person', contentAt: new Date().toISOString() } : tile;
    default:
      return tile;
  }
}

/** The board as it will be once main has the changes. A new tile waits for main, which gives it its id. */
const withChanges = (board: Board, changes: readonly BoardChange[]): Board =>
  changes.reduce<Board>((now, change) => {
    if (change.op === 'add') return now;
    if (change.op === 'remove') return { ...now, tiles: now.tiles.filter((x) => x.id !== change.tileId) };
    return { ...now, tiles: now.tiles.map((x) => (x.id === change.tileId ? changedTile(x, change) : x)) };
  }, board);

export interface OpenBoard {
  state: 'reading' | 'failed' | 'gone' | 'here';
  board: Board | null;
  /** Reads it again; answers as getBoard does. */
  reload: () => Promise<Board | null | undefined>;
  /** What the person did, shown at once and taken back when main refuses it. */
  change: (changes: BoardChange[]) => Promise<BoardAnswer>;
  step: <C extends 'board.rename' | 'board.undo' | 'board.redo'>(channel: C, payload: Omit<BridgeRequests[C], 'boardId'>) => Promise<BoardAnswer>;
}

/** One board, as main has it with the person's newest changes on top. It follows what bots do to it. */
export function useBoard(bridge: MajarraBridge, boardId: string): OpenBoard {
  const [main, setMain] = useState<Board | null>(null);
  const [state, setState] = useState<OpenBoard['state']>('reading');
  const [ahead, setAhead] = useState<readonly { changes: BoardChange[] }[]>([]);
  /** Steps go to main one after the other, in the order they were made. */
  const last = useRef<Promise<unknown>>(Promise.resolve());

  const take = useCallback((next: Board) => {
    // An answer that was overtaken on its way changes nothing.
    setMain((now) => (now && now.rev > next.rev ? now : next));
    setState('here');
  }, []);
  const reload = useCallback(async () => {
    const found = await getBoard(bridge, boardId);
    if (found) take(found);
    else if (found === null) setState('gone');
    else setState((now) => (now === 'here' ? now : 'failed'));
    return found;
  }, [bridge, boardId, take]);

  const onChanged = useEffectEvent((change: { boardId: string; rev: number }) => {
    if (change.boardId === boardId && change.rev > (main?.rev ?? -1)) void reload();
  });
  useEffect(() => onBoardChanged(bridge, (change) => onChanged(change)), [bridge]);
  useEffect(() => {
    void getBoard(bridge, boardId).then((found) => {
      if (found) take(found);
      else setState(found === null ? 'gone' : 'failed');
    });
  }, [bridge, boardId, take]);

  const send = useCallback(
    (run: () => Promise<BoardAnswer>, changes: BoardChange[]): Promise<BoardAnswer> => {
      const entry = { changes };
      setAhead((now) => [...now, entry]);
      const done = last.current.then(run).then((answer) => {
        if (answer.ok) take(answer.board);
        else void reload();
        setAhead((now) => now.filter((x) => x !== entry));
        return answer;
      });
      last.current = done;
      return done;
    },
    [take, reload],
  );
  const change = useCallback((changes: BoardChange[]) => send(() => changeBoard(bridge, boardId, changes), changes), [send, bridge, boardId]);
  const step = useCallback<OpenBoard['step']>((channel, payload) => send(() => boardStep(bridge, channel, { ...payload, boardId } as BridgeRequests[typeof channel]), []), [send, bridge, boardId]);

  const board = useMemo(() => main && ahead.reduce((now, { changes }) => withChanges(now, changes), main), [main, ahead]);
  return { state, board: state === 'gone' ? null : board, reload, change, step };
}
