import { useEffect, useState, type ReactNode } from 'react';
import type { MajarraBridge } from '../bridge';
import type { FileViewRequest } from '../fileview/api';
import { FileViewer, type FileLeft } from '../fileview/FileViewer';
import { folderEntries } from '../library/api';
import { FolderTree } from '../library/FolderTree';
import { LIBRARY_READY } from '../library/ready';
import { useThisWorkPanel } from '../shell/workPanelStore';
import { WorkPanelSlot } from '../shell/WorkPanel';
import { readFilesChanged } from './api';
import { LeftNote } from './LeftNote';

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

/** The work panel's Files tab: the file that is open, else what is in the chat's own folder. */
export function FilesTab({ bridge, threadId, request, onOpen, onClose, onFullView }: FilesTabProps): ReactNode {
  const panel = useThisWorkPanel();
  const [left, setLeft] = useState<FileLeft | null>(null);
  const folder = useChatFolder(bridge, LIBRARY_READY ? threadId : null);
  if (!request && !left && !folder) return null;
  return (
    <WorkPanelSlot tab="files">
      {request ? (
        <FileViewer
          bridge={bridge}
          request={request}
          onClose={(now) => {
            setLeft(now ?? null);
            onClose();
            if (now || folder) panel?.show('files');
          }}
          onKeep={onOpen}
          chat={threadId}
          onFullView={onFullView}
        />
      ) : (
        <>
          {left && (
            <LeftNote
              left={left}
              onOpen={() => onOpen(left.request)}
              onDismiss={() => {
                setLeft(null);
                if (!folder) panel?.leave('files');
              }}
            />
          )}
          {folder && threadId !== null && <FolderTree bridge={bridge} threadId={threadId} onOpen={onOpen} />}
        </>
      )}
    </WorkPanelSlot>
  );
}

/** Whether there is something in the chat's own folder. A chat with nothing in it has no tab for it. */
function useChatFolder(bridge: MajarraBridge, threadId: string | null): boolean {
  const [held, setHeld] = useState<{ threadId: string; some: boolean } | null>(null);
  useEffect(() => {
    if (threadId === null) return;
    let live = true;
    const look = () => void folderEntries(bridge, `chat:${threadId}`, '').then((answer) => live && setHeld({ threadId, some: answer.ok && answer.entries.length > 0 }));
    look();
    const stop = bridge.onFilesChanged?.((payload) => void (readFilesChanged(payload)?.kind === 'library' && look()));
    return () => {
      live = false;
      stop?.();
    };
  }, [bridge, threadId]);
  return held?.threadId === threadId && held?.some === true;
}
