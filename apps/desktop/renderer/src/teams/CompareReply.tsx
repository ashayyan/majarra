import type { ReactNode } from 'react';
import type { MajarraBridge } from '../bridge';
import type { ChatMessage } from '../chat/chatState';

export interface CompareReplyProps {
  bridge: MajarraBridge;
  threadId: string;
  message: ChatMessage;
}

/** Under a reply that compares: the answers side by side, with "Keep this one" on each. */
export const CompareReply: (props: CompareReplyProps) => ReactNode = () => null;
