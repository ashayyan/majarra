import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { APP_LANG, useT } from '../i18n';
import { AttachedFiles } from './AttachedFiles';
import {
  ATTACH_FILES_MAX,
  addAttached,
  attachDropped,
  attachUrl,
  dropEntries,
  pickAttachments,
  type AttachedFileView,
  type AttachPicked,
} from './attachments';

const LIST = new Intl.ListFormat(APP_LANG, { type: 'conjunction', style: 'long' });

export interface Attachments {
  /** P12-O3: what goes with the next message (ids and names only). */
  files: readonly AttachedFileView[];
  setFiles: (change: (now: AttachedFileView[]) => AttachedFileView[]) => void;
  /** A line about the last pick, drop or address. */
  note: string | null;
  setNote: (note: string | null) => void;
  clear: () => void;
  pick: (from?: 'composer' | 'folder') => Promise<void>;
  /** Files, folders or a picture the person dropped or pasted; only what they gave is read. */
  addData: (data: Pick<DataTransfer, 'files'> & { items?: DataTransfer['items'] }) => Promise<void>;
  /** Takes what main gives for one ask of someone else's: a found file, a chat, a long paste. Null: the message is full. */
  take: (ask: () => Promise<AttachPicked>) => Promise<AttachPicked | null>;
  pickImages: () => void;
  /** Says how to take a screenshot and waits for it in the box: Windows takes it, a paste brings it here. */
  awaitShot: () => void;
  openLink: () => void;
  link: {
    open: boolean;
    draft: string;
    busy: boolean;
    write: (text: string) => void;
    add: () => Promise<void>;
    close: () => void;
  };
  /** What the hidden picture picker is found by; `pickImages` opens it. */
  pickerId: string;
}

/** What goes with a message. Main reads every file, folder and address; the page holds names only. */
export function useAttachments(bridge: MajarraBridge | null, boxRef: RefObject<HTMLTextAreaElement | null>): Attachments {
  const t = useT();
  const [attached, setAttached] = useState<AttachedFileView[]>([]);
  const [note, setAttachNote] = useState<string | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkDraft, setLinkDraft] = useState('');
  const [linkBusy, setLinkBusy] = useState(false);
  const pickerId = useId();

  /** Composer audit: what came of a pick, a drop, a paste or an address: kept items join the box, refusals get one line. */
  const tookAttachments = (picked: AttachPicked) => {
    if (!picked.ok) {
      setAttachNote(t('chatAttachFailed'));
      return;
    }
    setAttached((kept) => addAttached(kept, picked.files));
    const lines: string[] = [];
    const named = (reasons: readonly string[]) =>
      LIST.format(picked.refused.filter((r) => reasons.includes(r.reason)).map((r) => `\u2068${r.name.slice(0, 80)}\u2069`));
    const groups = [
      [['too_large', 'not_text', 'unreadable'], 'chatAttachRefused'],
      [['not_public'], 'chatAttachNotPublic'],
      [['unreachable'], 'chatAttachUnreachable'],
      [['empty'], 'chatAttachEmpty'],
    ] as const;
    for (const [reasons, key] of groups) {
      const names = named(reasons);
      if (names !== '') lines.push(fillTemplate(t(key), { names }));
    }
    setAttachNote(lines.length > 0 ? lines.join(' ') : null);
  };

  /** Room left for one more item, else a note that the message is full. */
  const roomToAttach = (): boolean => {
    if (attached.length < ATTACH_FILES_MAX) return true;
    setAttachNote(fillTemplate(t('chatAttachFull'), { count: String(ATTACH_FILES_MAX) }));
    return false;
  };

  const attachFiles = async (from: 'composer' | 'folder' = 'composer') => {
    if (!bridge || !roomToAttach()) return;
    tookAttachments(await pickAttachments(bridge, from));
  };

  /** Composer audit: an https address or a GitHub repository, read by main as outside text. */
  const attachLink = async () => {
    const url = linkDraft.trim();
    if (!bridge || url === '' || linkBusy || !roomToAttach()) return;
    setLinkBusy(true);
    const picked = await attachUrl(bridge, url);
    setLinkBusy(false);
    tookAttachments(picked);
    if (picked.ok && picked.files.length > 0) {
      setLinkDraft('');
      setLinkOpen(false);
      boxRef.current?.focus();
    }
  };

  const attachData = async (data: Pick<DataTransfer, 'files'> & { items?: DataTransfer['items'] }) => {
    if (!bridge || !roomToAttach()) return;
    const entries = await dropEntries(data);
    if (entries.length === 0) {
      setAttachNote(t('chatAttachDropNothing'));
      return;
    }
    tookAttachments(await attachDropped(bridge, entries));
  };

  return {
    files: attached,
    setFiles: setAttached,
    note,
    setNote: setAttachNote,
    clear: () => {
      setAttached([]);
      setAttachNote(null);
    },
    pick: attachFiles,
    addData: attachData,
    take: async (ask) => {
      if (!roomToAttach()) return null;
      const picked = await ask();
      tookAttachments(picked);
      return picked;
    },
    pickImages: () => document.getElementById(pickerId)?.click(),
    awaitShot: () => {
      if (!roomToAttach()) return;
      setAttachNote(t('composerShotHow'));
      // Once the menu has given the focus back to its button.
      requestAnimationFrame(() => boxRef.current?.focus());
    },
    openLink: () => setLinkOpen(true),
    link: {
      open: linkOpen,
      draft: linkDraft,
      busy: linkBusy,
      write: setLinkDraft,
      add: attachLink,
      close: () => {
        setLinkOpen(false);
        boxRef.current?.focus();
      },
    },
    pickerId,
  };
}

/** What is attached, over the words in the composer: the files, what was refused, and the address box. */
export function AttachTray({ attach, onOpen }: { attach: Attachments; onOpen: ((file: AttachedFileView) => void) | undefined }) {
  const t = useT();
  const id = useId();
  const { link } = attach;
  const linkRef = useRef<HTMLInputElement>(null);
  // The field takes the focus when it opens, and again when an address could not be read.
  useEffect(() => {
    if (link.open && !link.busy) linkRef.current?.focus();
  }, [link.open, link.busy]);
  return (
    <>
      <AttachedFiles files={attach.files} onRemove={(gone) => attach.setFiles((kept) => kept.filter((f) => f.id !== gone))} onOpen={onOpen} />
      {attach.note && (
        <p className="muted small chat-attach-note" role="status">
          {attach.note}
        </p>
      )}
      {link.open && (
        // Composer audit: an https page or a GitHub repository; main reads it, never the bot.
        <div className="chat-attach-link" role="group" aria-labelledby={`${id}-link`}>
          <label id={`${id}-link`} htmlFor={`${id}-link-input`} className="small">
            {t('chatAttachLinkLabel')}
          </label>
          <input
            id={`${id}-link-input`}
            ref={linkRef}
            type="url"
            inputMode="url"
            className="chat-attach-link-input"
            value={link.draft}
            aria-describedby={`${id}-link-hint`}
            onChange={(e) => link.write(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Enter') {
                e.preventDefault();
                void link.add();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                link.close();
              }
            }}
          />
          <p id={`${id}-link-hint`} className="muted small">
            {t('chatAttachLinkHint')}
          </p>
          <button type="button" className="btn btn-small" disabled={link.busy || link.draft.trim() === ''} onClick={() => void link.add()}>
            {link.busy ? t('chatAttachLinkReading') : t('chatAttachLinkAdd')}
          </button>
          <button
            type="button"
            className="btn btn-small"
            onClick={link.close}
          >
            {t('chatAttachLinkCancel')}
          </button>
        </div>
      )}
      <input
        id={attach.pickerId}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        multiple
        hidden
        tabIndex={-1}
        onChange={(e) => {
          const files = e.currentTarget.files;
          if (files && files.length > 0) void attach.addData({ files });
          e.currentTarget.value = '';
        }}
      />
    </>
  );
}
