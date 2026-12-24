import type { ReactNode } from 'react';
import type { MajarraBridge } from '../bridge';

export interface TeamPanelProps {
  bridge: MajarraBridge;
  threadId: string;
  onOpenThread?: ((threadId: string) => void) | undefined;
}

/** The work panel's Team tab. It renders its own `<WorkPanelSlot tab="team">`, and nothing in a chat with no team and no helpers. */
export const TeamPanel: (props: TeamPanelProps) => ReactNode = () => null;
