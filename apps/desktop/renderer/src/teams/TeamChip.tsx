import type { ReactNode } from 'react';
import type { MajarraBridge } from '../bridge';
import type { ChatTeam } from './useChatTeam';

export interface TeamChipProps {
  bridge: MajarraBridge;
  threadId: string | null;
  botId: string | null;
  team: ChatTeam;
}

/** The team this chat works with, in the composer's row, and the way to change it. */
export const TeamChip: (props: TeamChipProps) => ReactNode = () => null;
