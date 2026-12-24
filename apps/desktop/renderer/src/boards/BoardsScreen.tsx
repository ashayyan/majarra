import { useState, type KeyboardEvent, type ReactNode } from 'react';
import type { BotSummary, MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import type { RoutineStart } from '../routines/RoutineEditor';
import { boardDone } from './api';
import { BoardList } from './BoardList';
import { BoardPage } from './BoardPage';
import { PROBLEM_KEYS } from './problems';
import type { Notice } from './useDesk';
import './boards.css';

/** What Boards opens on: a new board, or one of them. Without it: the list. */
export type BoardTarget = 'new' | { boardId: string };

export interface BoardsScreenProps {
  bridge: MajarraBridge;
  onClose: () => void;
  open?: BoardTarget | undefined;
  bots: readonly BotSummary[];
  onOpenThread: (threadId: string) => void;
  /** Opens the routine editor with this in it, for a tile that refreshes itself. */
  onNewRoutine: (start: RoutineStart) => void;
  /** Starts a new chat with these words in its message box. */
  onDraft: (text: string) => void;
}

const boardOf = (target: BoardTarget | undefined): string | null => (typeof target === 'object' ? target.boardId : null);

/** The boards the person keeps: all of them, or the one that is open. */
export function BoardsScreen({ bridge, onClose, open, bots, onOpenThread, onNewRoutine, onDraft }: BoardsScreenProps): ReactNode {
  const t = useT();
  const [target, setTarget] = useState(open);
  const [boardId, setBoardId] = useState(boardOf(open));
  const [name, setName] = useState<string>();
  const [making, setMaking] = useState(open === 'new');
  const [notice, setNotice] = useState<Notice | null>(null);
  // Opened again for something else while it was on screen.
  if (target !== open) {
    setTarget(open);
    setBoardId(boardOf(open));
    setName(undefined);
    setMaking(open === 'new');
  }
  const show = (id: string | null, called?: string) => {
    setNotice(null);
    setMaking(false);
    setBoardId(id);
    setName(called);
  };
  const restore = async (id: string) => {
    setNotice(null);
    const answer = await boardDone(bridge, 'board.restore', id);
    if (answer.ok) show(id);
    else setNotice({ words: t(PROBLEM_KEYS[answer.problem]), bad: true });
  };
  const remove = async (id: string, was: string) => {
    const answer = await boardDone(bridge, 'board.remove', id);
    show(null);
    setNotice(answer.ok ? { words: fillTemplate(t('boardWasRemoved'), { name: was }), actions: [{ label: 'boardRestore', run: () => void restore(id) }] } : { words: t(PROBLEM_KEYS[answer.problem]), bad: true });
  };
  if (boardId !== null) {
    return (
      <BoardPage key={boardId} bridge={bridge} boardId={boardId} name={name} bots={bots} onOpenThread={onOpenThread} onNewRoutine={onNewRoutine} onDraft={onDraft} onBack={() => show(null)} onRemove={(id, was) => void remove(id, was)} />
    );
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    onClose();
  };
  return (
    <div className="board-keys" onKeyDown={onKeyDown}>
      <BoardList bridge={bridge} onBack={onClose} onOpen={show} making={making} onMaking={setMaking} notice={notice} onNotice={setNotice} />
    </div>
  );
}
