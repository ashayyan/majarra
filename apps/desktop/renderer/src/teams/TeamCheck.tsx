import type { ReactNode } from 'react';
import type { MajarraBridge } from '../bridge';

export interface TeamCheckProps {
  bridge: MajarraBridge;
  threadId: string;
  /** How long God mode would run. */
  minutes: number;
  /** Whether the chat's team may work that long alone; until it is called, it may. */
  onCheck: (ok: boolean) => void;
}

/** In God mode's sheet: the roles of the chat's team that may not work alone, and the backup that may. */
export const TeamCheck: (props: TeamCheckProps) => ReactNode = () => null;
