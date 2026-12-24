import type { ReactNode } from 'react';
import type { MajarraBridge } from '../bridge';
import type { ChatMessage } from '../chat/chatState';

export interface PictureResultProps {
  bridge: MajarraBridge;
  threadId: string;
  message: ChatMessage;
}

/** Under a reply that made pictures: the pictures. */
export const PictureResult: (props: PictureResultProps) => ReactNode = () => null;
