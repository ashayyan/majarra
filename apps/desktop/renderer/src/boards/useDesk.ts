import { useRef, useState } from 'react';
import type { BotSummary, MajarraBridge } from '../bridge';
import type { BoardChange } from '../featureRequests';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { listRoutines } from '../routines/api';
import type { RoutineStart } from '../routines/RoutineEditor';
import { useMinute } from '../shell/useMinute';
import type { Board, BoardAnswer, BoardProblem, BoardTile } from './api';
import { inOrder } from './grid';
import { PROBLEM_KEYS } from './problems';
import { oneLine, TILE_NAME_MAX } from './types';
import { useBoard, type OpenBoard } from './useBoard';
import { useRefreshing, type Refreshing } from './useRefreshing';

/** Something that happened, in words, with what can be done about it. */
export interface Notice {
  words: string;
  bad?: boolean;
  actions?: { label: MessageKey; run: () => void }[];
}
/** The person took a tile off; `next` is the one beside it. */
export interface Removed {
  next: string | null;
}
/** The one part of a board that is being written. */
export interface Writing {
  tileId: string;
  what: 'name' | 'note';
}

export interface DeskWays {
  bridge: MajarraBridge;
  boardId: string;
  bots?: readonly BotSummary[] | undefined;
  onOpenThread?: ((threadId: string) => void) | undefined;
  onNewRoutine?: ((start: RoutineStart) => void) | undefined;
  onDraft?: ((text: string) => void) | undefined;
}

export interface Desk {
  bridge: MajarraBridge;
  state: OpenBoard['state'];
  board: Board | null;
  now: number;
  notice: Notice | null;
  say: (notice: Notice | null) => void;
  /** The person has seen it. */
  closeNotice: () => void;
  removed: Removed | null;
  writing: Writing | null;
  write: (writing: Writing | null) => void;
  running: ReadonlyMap<string, Refreshing>;
  botName: (id: string | null) => string | undefined;
  reload: () => void;
  /** `mine` is the person's own text: it is theirs to copy or to send again when it could not be saved. */
  change: (changes: BoardChange[], mine?: string) => Promise<BoardAnswer>;
  add: (change: Omit<Extract<BoardChange, { op: 'add' }>, 'op'>) => Promise<BoardTile | null>;
  rename: (name: string) => void;
  undo: () => void;
  redo: () => void;
  putBack: (tile: BoardTile) => void;
  remove: (tile: BoardTile) => void;
  duplicate: (tile: BoardTile) => void;
  refresh: (tileIds: string[]) => void;
  /** Left out where there is no way to do it from here. */
  openThread?: ((threadId: string) => void) | undefined;
  keepFresh?: ((tile: BoardTile) => void) | undefined;
  ask?: ((tile: BoardTile) => void) | undefined;
  /** The person came back to the board: a routine they made for a tile is joined to it. */
  onBack: () => void;
}

/** What a routine tells the bot: the sentence main uses when Refresh is pressed. */
const freshPrompt = (boardId: string, tileId: string): string =>
  `Refresh these tiles on board ${boardId} with new data: ${tileId}. Look at each with boards__look first, keep its columns, then save it with boards__draw.`;

/** A board and all that can be done with it, whichever surface it is on. */
export function useDesk({ bridge, boardId, bots, onOpenThread, onNewRoutine, onDraft }: DeskWays): Desk {
  const t = useT();
  const now = useMinute();
  const { state, board, reload, change: send, step } = useBoard(bridge, boardId);
  const [notice, say] = useState<Notice | null>(null);
  /** Words of the person that are not on the board. They wait here until they are copied, saved or let go. */
  const [unsaved, setUnsaved] = useState<readonly Notice[]>([]);
  const [removed, setRemoved] = useState<Removed | null>(null);
  const [writing, write] = useState<Writing | null>(null);
  const nameOf = (id: string): string => board?.tiles.find((x) => x.id === id)?.name ?? '';

  const { running, refresh: startRefresh } = useRefreshing(bridge, board, reload, (tileIds, threadId) =>
    say({
      words: tileIds.map((id) => fillTemplate(t('boardRefreshNothing'), { name: nameOf(id) })).join(' '),
      ...(onOpenThread && { actions: [{ label: 'boardOpenChat', run: () => onOpenThread(threadId) }] }),
    }),
  );

  const refused = (problem: BoardProblem): void => say({ words: t(PROBLEM_KEYS[problem]), bad: true });
  const keep = (words: string, mine: string, again?: () => void): void => {
    const copy = bridge.copyText;
    const letGo = () => setUnsaved((all) => all.filter((x) => x !== kept));
    const failed = () => say({ words: t('boardCopyFailed'), bad: true });
    const onCopy = () =>
      void copy?.(mine).then((ok) => {
        if (!ok) return failed();
        letGo();
        say({ words: t('boardCopied') });
      }, failed);
    const onRetry = () => {
      letGo();
      again?.();
    };
    const kept: Notice = { words: again ? t('boardNotSaved') : words, bad: true, actions: [...(again ? [{ label: 'retry' as const, run: onRetry }] : []), ...(copy ? [{ label: 'boardCopyMine' as const, run: onCopy }] : [])] };
    setUnsaved((all) => [...all, kept]);
  };
  const change: Desk['change'] = async (changes, mine) => {
    say(null);
    const [first] = changes;
    const name = first && 'tileId' in first ? nameOf(first.tileId) : '';
    const answer = await send(changes);
    if (answer.ok) return answer;
    const why = answer.problem === 'changed' ? fillTemplate(t('boardChangedFirst'), { name }) : t(PROBLEM_KEYS[answer.problem]);
    if (mine) keep(why, mine, answer.problem === 'failed' ? () => void change(changes, mine) : undefined);
    else say({ words: why, bad: answer.problem !== 'changed' });
    return answer;
  };
  const back = async (channel: 'board.undo' | 'board.redo', force = false) => {
    say(null);
    const answer = await step(channel, channel === 'board.undo' && force ? { force: true } : {});
    if (answer.ok) return;
    if (answer.problem === 'changed' && channel === 'board.undo') say({ words: t('boardUndoOver'), actions: [{ label: 'boardUndoAnyway', run: () => void back(channel, true) }] });
    else refused(answer.problem);
  };
  const undo = () => {
    if (board?.undo) void back('board.undo');
  };
  const add: Desk['add'] = async (tile) => {
    const had = new Set(board?.tiles.map((x) => x.id));
    const answer = await change([{ op: 'add', ...tile }]);
    return answer.ok ? (answer.board.tiles.find((x) => !had.has(x.id)) ?? null) : null;
  };

  const refresh = async (tileIds: string[]) => {
    say(null);
    const answer = await startRefresh(tileIds);
    if (!answer) return refused('failed');
    const why = new Set(answer.refused.map((r) => t(PROBLEM_KEYS[r.problem])));
    const answered = new Set([...answer.started, ...answer.refused].map((x) => x.tileId));
    if (tileIds.some((id) => !answered.has(id))) why.add(t('boardRefreshLater'));
    if (why.size > 0) say({ words: [...why].join(' '), bad: true });
  };

  // The routine editor stands over the board, and says nothing when it is done: what is new when the
  // person is back, and names the tile, is the routine they made for it.
  const waiting = useRef<{ tileId: string; before: Promise<ReadonlySet<string>> } | null>(null);
  const keepFresh = (tile: BoardTile) => {
    const ids = listRoutines(bridge).then((list) => new Set(list.ok ? list.value.map((r) => r.id) : []));
    waiting.current = { tileId: tile.id, before: ids };
    const bot = bots?.find((b) => b.id === tile.botId);
    if (bot?.approvalLevel === 'ask_always') say({ words: t('boardFreshWaits') });
    onNewRoutine?.({ name: oneLine(fillTemplate(t('boardFreshName'), { name: tile.name }), TILE_NAME_MAX), prompt: freshPrompt(boardId, tile.id), botId: tile.botId });
  };
  const onBack = async () => {
    const wait = waiting.current;
    if (!wait) return;
    const [before, list] = await Promise.all([wait.before, listRoutines(bridge)]);
    const made = list.ok ? list.value.find((r) => !before.has(r.id) && r.prompt.includes(wait.tileId)) : undefined;
    if (!made || waiting.current !== wait) return;
    waiting.current = null;
    const answer = await change([{ op: 'routine', tileId: wait.tileId, routineId: made.id }]);
    if (answer.ok) say({ words: fillTemplate(t('boardFreshOn'), { name: nameOf(wait.tileId) }) });
  };

  const rename = async (name: string) => {
    say(null);
    const answer = await step('board.rename', { name });
    if (!answer.ok) keep(t(PROBLEM_KEYS[answer.problem]), name, answer.problem === 'failed' ? () => void rename(name) : undefined);
  };

  return {
    bridge,
    state,
    board,
    now,
    notice: notice ?? unsaved.at(-1) ?? null,
    say,
    closeNotice: () => (notice ? say(null) : setUnsaved((all) => all.slice(0, -1))),
    removed,
    writing,
    write,
    running,
    botName: (id) => bots?.find((b) => b.id === id)?.name,
    reload: () => void reload(),
    change,
    add,
    rename: (name) => void rename(name),
    undo,
    redo: () => {
      if (board?.redo) void back('board.redo');
    },
    putBack: (tile) => {
      say(null);
      void step('board.undo', { tileId: tile.id }).then((answer) =>
        answer.ok ? say({ words: fillTemplate(t('boardWasPutBack'), { name: tile.name }), actions: [{ label: 'boardUndo', run: () => void back('board.undo') }] }) : refused(answer.problem),
      );
    },
    remove: (tile) => {
      const order = inOrder(board?.tiles ?? []);
      const at = order.findIndex((x) => x.id === tile.id);
      setRemoved({ next: (order[at + 1] ?? order[at - 1])?.id ?? null });
      void change([{ op: 'remove', tileId: tile.id }]).then((answer) => {
        if (answer.ok) say({ words: fillTemplate(t('boardWasRemoved'), { name: tile.name }), actions: [{ label: 'boardUndo', run: () => void back('board.undo') }] });
      });
    },
    duplicate: (tile) => {
      const end = Math.max(0, ...(board?.tiles.map((x) => x.place.y + x.place.h) ?? []));
      void add({ name: oneLine(fillTemplate(t('boardCopyName'), { name: tile.name }), TILE_NAME_MAX), content: tile.content, view: tile.view, place: { ...tile.place, y: end } });
    },
    refresh: (tileIds) => void refresh(tileIds),
    openThread: onOpenThread,
    keepFresh: onNewRoutine && bridge.channels.includes('routine.list') ? keepFresh : undefined,
    ask: onDraft && ((tile) => onDraft(fillTemplate(t('boardAskDraft'), { tile: tile.name, board: board?.name ?? '' }))),
    onBack: () => void onBack(),
  };
}
