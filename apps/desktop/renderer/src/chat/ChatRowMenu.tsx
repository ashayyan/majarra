import type { ReactNode } from 'react';
import type { MajarraBridge, ThreadSummary } from '../bridge';

export interface ChatRowMenuProps {
  bridge: MajarraBridge;
  thread: ThreadSummary;
  /** The chat's name, pin or place changed: the lists are read again. */
  onRename: () => void;
  /** These chats are gone: the one asked for, with its helpers. */
  onDeleted: (threadIds: readonly string[]) => void;
}

/** What else a chat's row in the sidebar can do. Every list of chats puts it after the row. */
export const ChatRowMenu: (props: ChatRowMenuProps) => ReactNode = () => null;
