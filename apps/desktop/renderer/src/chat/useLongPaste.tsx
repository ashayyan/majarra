import { useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import type { MajarraBridge } from '../bridge';
import { HELD, HeldKey } from '../godmode/HeldKey';
import { useT } from '../i18n';
import { attachText } from './essentialsApi';
import { typeIn } from './typeIn';
import type { Attachments } from './useAttachments';

interface LongPaste {
  onLongText: (text: string) => void;
  /** Call from the box's onKeyDown first; true when the key was used here. */
  onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => boolean;
  /** What was done with the paste, and the other way, while its file is still there; or that it was held back for a key. */
  note: ReactNode;
  /** The message went without a paste that was held back. */
  drop: () => void;
}

/** A long paste goes along as a file, so the box still shows what the person wrote. */
export function useLongPaste({ bridge, attach, draft, boxRef }: { bridge: MajarraBridge | null; attach: Attachments; draft: string; boxRef: RefObject<HTMLTextAreaElement | null> }): LongPaste {
  const t = useT();
  const [last, setLast] = useState<{ id: string; text: string; draft: string } | null>(null);
  /** A paste with a key in it, held back until the person says so. */
  const [held, setHeld] = useState<string | null>(null);
  const pasted = last !== null && attach.files.some((f) => f.id === last.id) ? last : null;

  const takeBack = () => {
    if (!pasted) return;
    attach.setFiles((now) => now.filter((f) => f.id !== pasted.id));
    setLast(null);
  };

  const take = async (text: string, secretOk: boolean) => {
    if (!bridge) return;
    setHeld(null);
    const picked = await attach.take(() => attachText(bridge, t('chatPasteName'), text, secretOk));
    const file = picked?.ok ? picked.files[0] : undefined;
    if (file) return setLast({ id: file.id, text, draft });
    attach.setNote(null);
    if (picked?.ok === false && picked.code === HELD) return setHeld(text);
    // It could not be a file: it is text in the message, as any other paste.
    if (boxRef.current) typeIn(boxRef.current, text);
  };

  return {
    onLongText: (text) => void take(text, false),
    drop: () => setHeld(null),
    onKeyDown: (e) => {
      // The box's own undo knows nothing of the file. Once more was typed, that is undone first.
      if (!pasted || pasted.draft !== draft || e.key.toLowerCase() !== 'z' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return false;
      e.preventDefault();
      takeBack();
      return true;
    },
    note: held !== null ? (
      <HeldKey
        onSendAsIs={() => {
          boxRef.current?.focus();
          void take(held, true);
        }}
      >
        <p className="field-hint">{t('chatPasteHeld')}</p>
      </HeldKey>
    ) : pasted && (
      <p className="chat-pasted" role="status">
        {t('chatPasteLong')}{' '}
        <button
          type="button"
          className="btn btn-quiet btn-small"
          onClick={() => {
            takeBack();
            if (boxRef.current) typeIn(boxRef.current, pasted.text);
          }}
        >
          {t('chatPasteInstead')}
        </button>
      </p>
    ),
  };
}
