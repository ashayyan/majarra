import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MajarraBridge, ThreadSummary } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { RowMenu } from '../states/RowMenu';
import { RenameField } from './RenameField';
import { useChatActions } from './useChatActions';

export interface ChatRowMenuProps {
  bridge: MajarraBridge;
  thread: ThreadSummary;
  /** The chat's name, pin or place changed: the lists are read again. */
  onRename: () => void;
  /** These chats left the list, deleted or archived: the one asked for, with its helpers. */
  onDeleted: (threadIds: readonly string[]) => void;
}

/** The row that takes the focus when these chats go: the next one in the list, else the one before. */
function neighbour(row: Element | null | undefined, gone: readonly string[]): HTMLElement | null {
  const rows = [...(row?.closest('section, nav')?.querySelectorAll<HTMLElement>('[data-thread]') ?? [])];
  const at = rows.findIndex((r) => row?.contains(r));
  const stays = (r: HTMLElement) => !gone.includes(r.dataset.thread ?? '');
  return rows.slice(at + 1).find(stays) ?? rows.slice(0, Math.max(0, at)).findLast(stays) ?? null;
}

/** What else a chat's row in the sidebar can do. Every list of chats puts it after the row. */
export function ChatRowMenu({ bridge, thread, onRename, onDeleted }: ChatRowMenuProps) {
  const t = useT();
  const root = useRef<HTMLSpanElement>(null);
  const [renaming, setRenaming] = useState(false);
  const row = () => root.current?.closest('.side-row');
  // The row is hidden while its name is written. It is back once the field is gone, and takes the
  // focus the field had; where the person went elsewhere meanwhile, the focus stays there.
  useLayoutEffect(() => {
    if (!renaming) return undefined;
    return () => {
      if (document.activeElement === document.body) row()?.querySelector<HTMLElement>('[data-thread]')?.focus();
    };
  }, [renaming]);
  const { items, dialog } = useChatActions({
    bridge,
    thread,
    rename: () => setRenaming(true),
    onChanged: onRename,
    onDeleted: (ids) => {
      (neighbour(row(), ids) ?? document.querySelector<HTMLElement>('[data-new-chat]'))?.focus();
      onDeleted(ids);
    },
  });

  // The right button and Shift+F10 open the same menu anywhere on the row.
  useEffect(() => {
    const at = root.current?.closest<HTMLElement>('.side-row');
    if (!at) return;
    const openMenu = (e: Event) => {
      const button = root.current?.querySelector<HTMLElement>('[data-row-menu][aria-expanded="false"]');
      if (!button) return;
      e.preventDefault();
      button.click();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) openMenu(e);
    };
    at.addEventListener('contextmenu', openMenu);
    at.addEventListener('keydown', onKey);
    return () => {
      at.removeEventListener('contextmenu', openMenu);
      at.removeEventListener('keydown', onKey);
    };
  }, []);

  return (
    <span ref={root} className="chat-row-menu" data-keeps-drawer="">
      {renaming ? (
        <RenameField
          bridge={bridge}
          chat={thread}
          onDone={(title) => {
            setRenaming(false);
            if (title !== null) onRename();
          }}
        />
      ) : (
        <RowMenu label={fillTemplate(t('chatRowMore'), { name: thread.title })} items={items} mark={thread.id} />
      )}
      {dialog}
    </span>
  );
}
