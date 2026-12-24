import type { ReactNode } from 'react';
import type { MajarraBridge } from '../bridge';
import type { ChatMessage } from './chatState';

export interface ReplyActionsProps {
  bridge: MajarraBridge;
  threadId: string;
  message: ChatMessage;
  onOpenThread?: ((threadId: string) => void) | undefined;
}

/** On a reply, after Copy: ask for it once more, or go on from here in a new chat. */
export const ReplyActions: (props: ReplyActionsProps) => ReactNode = () => null;
