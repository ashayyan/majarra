import type { ReactNode } from 'react';
import type { MajarraBridge } from '../bridge';
import type { ChatMessage } from '../chat/chatState';

export interface SourceListProps {
  bridge: MajarraBridge;
  threadId: string;
  message: ChatMessage;
}

/** Under a reply that did web research: the pages it read. */
export const SourceList: (props: SourceListProps) => ReactNode = () => null;
