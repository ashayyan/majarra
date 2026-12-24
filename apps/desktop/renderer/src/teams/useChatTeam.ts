import { useState } from 'react';
import type { MajarraBridge } from '../bridge';

/** The team a chat works with, as its composer knows it. */
export interface ChatTeam {
  /** The picker is open. */
  picking: boolean;
  setPicking: (open: boolean) => void;
  /** Hands a new chat the team picked before its first message. */
  settle: (threadId: string) => Promise<void>;
}

export const useChatTeam: (bridge: MajarraBridge | null, threadId: string | null) => ChatTeam = () => {
  const [picking, setPicking] = useState(false);
  return { picking, setPicking, settle: async () => undefined };
};
