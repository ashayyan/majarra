import { useState, type ReactNode } from 'react';
import type { MajarraBridge, ThreadSummary } from '../bridge';
import { useT } from '../i18n';
import type { RowMenuItem } from '../states/RowMenu';
import { DeleteChat } from './DeleteChat';
import { archiveChat, pinChat } from './essentialsApi';
import { tellPutAway } from './putAway';
import { SaveChat } from './SaveChat';

interface ChatActionsInput {
  bridge: MajarraBridge | null;
  /** Undefined until the chat is in the list. */
  thread: ThreadSummary | undefined;
  /** Opens the field the chat's name is written in. */
  rename: () => void;
  /** Its pin changed. */
  onChanged: () => void;
  /** These chats left the list: deleted, or archived. */
  onDeleted: (threadIds: readonly string[]) => void;
}

/** What can be done to a whole chat, the same from its row and from its own menu, with the dialogs it opens. */
export function useChatActions({ bridge, thread, rename, onChanged, onDeleted }: ChatActionsInput): { items: RowMenuItem[]; dialog: ReactNode } {
  const t = useT();
  const [open, setOpen] = useState<'save' | 'delete' | null>(null);
  const close = () => setOpen(null);
  if (!bridge || !thread) return { items: [], dialog: null };
  const change = (done: Promise<{ ok: boolean }>, after: () => void) =>
    void done.then((r) => (r.ok ? after() : tellPutAway(bridge, 'failed', thread)));
  const archived = () => {
    tellPutAway(bridge, 'archived', thread);
    onDeleted([thread.id]);
  };
  const pinned = thread.pinnedAt !== undefined;
  const items: RowMenuItem[] = [
    { id: 'rename', label: t('chatRename'), icon: 'edit', run: rename },
    { id: 'pin', label: t(pinned ? 'chatUnpin' : 'chatPin'), icon: 'pin', run: () => change(pinChat(bridge, thread.id, !pinned), onChanged) },
    { id: 'archive', label: t('chatArchive'), icon: 'archive', run: () => change(archiveChat(bridge, thread.id, true), archived) },
    { id: 'save', label: t('chatSaveFile'), icon: 'download', run: () => setOpen('save') },
    { id: 'delete', label: t('chatDelete'), icon: 'trash', bad: true, run: () => setOpen('delete') },
  ];
  return {
    items,
    dialog:
      open === 'save' ? (
        <SaveChat
          bridge={bridge}
          thread={thread}
          onClose={close}
          onSaved={() => {
            close();
            tellPutAway(bridge, 'saved', thread);
          }}
        />
      ) : open === 'delete' ? (
        <DeleteChat
          bridge={bridge}
          thread={thread}
          onClose={close}
          onDeleted={(ids, undoMs) => {
            tellPutAway(bridge, 'deleted', thread, undoMs);
            onDeleted(ids);
            close();
          }}
        />
      ) : null,
  };
}
