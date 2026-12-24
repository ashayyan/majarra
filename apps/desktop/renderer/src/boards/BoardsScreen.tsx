import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import type { BotSummary, MajarraBridge } from '../bridge';
import { useT } from '../i18n';
import type { RoutineStart } from '../routines/RoutineEditor';
import { ViewHead } from '../states/ViewHead';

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

/** The boards the person keeps. */
export function BoardsScreen({ onClose }: BoardsScreenProps): ReactNode {
  const t = useT();
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    onClose();
  };
  return (
    <section aria-labelledby={titleId} onKeyDown={onKeyDown}>
      <ViewHead titleId={titleId} title={t('boardTitle')} headingRef={heading} onBack={onClose} />
    </section>
  );
}
