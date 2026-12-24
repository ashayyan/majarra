import type { ReactNode } from 'react';
import type { MajarraBridge } from '../bridge';
import type { FileViewRequest } from '../fileview/api';
import { FileViewer } from '../fileview/FileViewer';
import { WorkPanelSlot } from '../shell/WorkPanel';

export interface FilesTabProps {
  bridge: MajarraBridge;
  threadId: string | null;
  /** The open file; null: none is open. */
  request: FileViewRequest | null;
  onOpen: (request: FileViewRequest) => void;
  onClose: () => void;
  /** Gives the open file the main surface. */
  onFullView?: ((request: FileViewRequest) => void) | undefined;
}

/** The work panel's Files tab: the file that is open. */
export function FilesTab({ bridge, threadId, request, onOpen, onClose }: FilesTabProps): ReactNode {
  if (!request) return null;
  return (
    <WorkPanelSlot tab="files">
      <FileViewer bridge={bridge} request={request} onClose={onClose} onKeep={onOpen} chat={threadId} />
    </WorkPanelSlot>
  );
}
