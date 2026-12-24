import type { ReactNode } from 'react';
import type { BoardTarget } from '../boards/BoardsScreen';
import type { BotSummary, MajarraBridge } from '../bridge';
import { DocumentsScreen } from '../documents/DocumentsScreen';
import type { FileViewRequest } from '../fileview/api';

export interface LibraryScreenProps {
  bridge: MajarraBridge;
  onClose: () => void;
  bots: readonly BotSummary[];
  /** A file or sheet to show over the whole surface ("Full view" in a chat). Without it: the list. */
  file?: FileViewRequest | undefined;
  onOpenThread: (threadId: string) => void;
  onOpenBoard: (target: BoardTarget) => void;
}

/** What the bots made. Until the Library is ready: the documents they delivered. */
export function LibraryScreen({ bridge, onClose }: LibraryScreenProps): ReactNode {
  return <DocumentsScreen bridge={bridge} onClose={onClose} />;
}
