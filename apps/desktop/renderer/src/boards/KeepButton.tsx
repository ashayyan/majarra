import type { ReactNode } from 'react';
import type { BridgeRequests, MajarraBridge } from '../bridge';

/** What one press keeps: the tiles of board.keep. */
export type KeepTiles = BridgeRequests['board.keep']['tiles'];

export interface KeepButtonProps {
  bridge: MajarraBridge;
  threadId: string | null;
  tiles: KeepTiles;
}

/** On a visual in a reply: keeps it on a board. */
export const KeepButton: (props: KeepButtonProps) => ReactNode = () => null;
