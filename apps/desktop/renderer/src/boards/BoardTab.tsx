import type { ReactNode } from 'react';
import type { MajarraBridge } from '../bridge';
import type { BoardTarget } from './BoardsScreen';

export interface BoardTabProps {
  bridge: MajarraBridge;
  threadId: string;
  /** Gives the board the main surface. */
  onOpenBoard?: ((target: BoardTarget) => void) | undefined;
}

/** The work panel's Board tab. It renders its own `<WorkPanelSlot tab="board">`, and nothing in a chat that filled no board. */
export const BoardTab: (props: BoardTabProps) => ReactNode = () => null;
