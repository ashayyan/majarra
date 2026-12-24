import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import type { MajarraBridge } from '../bridge';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { WorkPanelSlot } from '../shell/WorkPanel';
import { useThisWorkPanel } from '../shell/workPanelStore';
import { listBoards, onBoardChanged } from './api';
import { BoardGrid } from './BoardGrid';
import { BoardNotice } from './BoardNotice';
import type { BoardTarget } from './BoardsScreen';
import { useDesk } from './useDesk';
import { useNextTile } from './useNextTile';
import './boards.css';

export interface BoardTabProps {
  bridge: MajarraBridge;
  threadId: string;
  /** Gives the board the main surface. */
  onOpenBoard?: ((target: BoardTarget) => void) | undefined;
}

/** The work panel's Board tab: the board this chat kept to or updated last. A chat that filled no board has no such tab. */
export function BoardTab({ bridge, threadId, onOpenBoard }: BoardTabProps): ReactNode {
  const [found, setFound] = useState<{ threadId: string; boardId: string | null } | null>(null);
  const onRead = useEffectEvent(() => {
    void listBoards(bridge).then((list) => {
      // The one used last comes first.
      if (list) setFound({ threadId, boardId: list.boards.find((b) => b.threadIds.includes(threadId))?.id ?? null });
    });
  });
  useEffect(() => {
    onRead();
    return onBoardChanged(bridge, () => onRead());
  }, [bridge, threadId]);
  if (!found?.boardId || found.threadId !== threadId) return null;
  return (
    <WorkPanelSlot tab="board">
      <PanelBoard key={found.boardId} bridge={bridge} boardId={found.boardId} onOpenBoard={onOpenBoard} />
    </WorkPanelSlot>
  );
}

function PanelBoard({ bridge, boardId, onOpenBoard }: { bridge: MajarraBridge; boardId: string } & Pick<BoardTabProps, 'onOpenBoard'>) {
  const t = useT();
  const work = useThisWorkPanel();
  const desk = useDesk({ bridge, boardId });
  const { board } = desk;
  const heading = useRef<HTMLHeadingElement>(null);
  useNextTile(desk.removed, heading);
  if (!board) return null;
  return (
    <section className="board-panel" aria-label={board.name}>
      <div className="board-panel-head">
        <h2 ref={heading} tabIndex={-1} dir="auto">{board.name}</h2>
        {onOpenBoard && (
          <button
            type="button"
            className="btn btn-small"
            onClick={() => {
              // One board, one place: it is not shown beside itself.
              work?.close();
              onOpenBoard({ boardId });
            }}
          >
            <LineIcon name="external" size={16} />
            {t('boardOpenFull')}
          </button>
        )}
      </div>
      <BoardGrid desk={desk} tiles={board.tiles} panel />
      <BoardNotice notice={desk.notice} onClose={desk.closeNotice} />
    </section>
  );
}
