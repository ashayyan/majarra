import type { ReactNode } from 'react';
import type { MajarraBridge } from '../bridge';

export interface SidePanelProps {
  bridge: MajarraBridge;
  threadId: string;
  /** "Add to chat": puts an answer in the message box and sends nothing. */
  onAddToChat: (text: string) => void;
}

/** The work panel's side chat. It renders its own `<WorkPanelSlot tab="side">`, and nothing while no side chat is open. */
export const SidePanel: (props: SidePanelProps) => ReactNode = () => null;
