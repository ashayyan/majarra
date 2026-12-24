import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { filterMembers, mentionAt } from './mentions';
import { PlanetDot } from '../planets/PlanetDot';
import type { Speaker } from './RoomSky';

/**
 * @mention autocomplete for a room thread's composer (P2-F2): the WAI-ARIA combobox pattern on the
 * textarea. Typing `@` opens a listbox of the room's members filtered as you type (NFC + lower case,
 * like main's routing); focus stays in the box and aria-activedescendant marks the option. Arrows
 * move (wrapping), Enter or Tab inserts "@Name ", Escape closes until the next `@`. Keys are never
 * taken while an IME is composing.
 */
export interface Mentions {
  /** Spread on the textarea. */
  boxProps: {
    role?: 'combobox';
    'aria-autocomplete'?: 'list';
    'aria-expanded'?: boolean;
    'aria-controls'?: string;
    'aria-activedescendant'?: string;
  };
  /** Call from the textarea's onKeyDown first; true when the key was used here. */
  onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => boolean;
  /** Call after the text or caret moved (onChange, onSelect, onClick). */
  sync: (text: string, caret: number) => void;
  /** The listbox and its polite count, or null while closed. */
  list: React.ReactNode;
}

export function useMentions({
  members,
  leadId,
  draft,
  setDraft,
  boxRef,
}: {
  /** The room's live members; none (or not a room) turns the combobox off. */
  members: readonly Speaker[] | null;
  leadId: string | null;
  draft: string;
  setDraft: (text: string) => void;
  boxRef: RefObject<HTMLTextAreaElement | null>;
}): Mentions {
  const t = useT();
  const listId = useId();
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  /** The `@` position the person closed with Escape; it stays closed until another `@`. */
  const [dismissed, setDismissed] = useState<number | null>(null);
  /** Where the caret goes once the inserted name is in the box (before the next key can land). */
  const pendingCaret = useRef<number | null>(null);
  useLayoutEffect(() => {
    const pos = pendingCaret.current;
    const box = boxRef.current;
    if (pos === null || !box || box.value !== draft) return;
    pendingCaret.current = null;
    box.setSelectionRange(pos, pos);
  });

  const on = members !== null && members.length > 0;
  const at = on ? mentionAt(draft, Math.min(caret, draft.length)) : null;
  const open = at !== null && at.start !== dismissed;
  const options = open && members ? filterMembers(members, at.query) : [];
  const current = options.length > 0 ? Math.min(active, options.length - 1) : -1;
  const optionId = (i: number) => `${listId}-opt-${i}`;

  const sync = (text: string, next: number) => {
    setCaret(next);
    const found = on ? mentionAt(text, next) : null;
    if (found?.start !== at?.start || found?.query !== at?.query) setActive(0);
    if (dismissed !== null && found?.start !== dismissed) setDismissed(null);
  };

  const pick = (member: Speaker) => {
    if (!at) return;
    const end = Math.min(caret, draft.length);
    const insert = `@${member.name} `;
    const text = draft.slice(0, at.start) + insert + draft.slice(end);
    const pos = at.start + insert.length;
    pendingCaret.current = pos;
    setDraft(text);
    setCaret(pos);
    setActive(0);
    boxRef.current?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    // IME: while composing (or the 229 key of some IMEs) the keys belong to the input method.
    if (!open || e.nativeEvent.isComposing || e.keyCode === 229) return false;
    if (e.key === 'Escape') {
      e.preventDefault();
      setDismissed(at.start);
      return true;
    }
    if (options.length === 0) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const by = e.key === 'ArrowDown' ? 1 : -1;
      setActive((current + by + options.length) % options.length);
      return true;
    }
    if ((e.key === 'Enter' && !e.shiftKey) || (e.key === 'Tab' && !e.shiftKey)) {
      const member = options[current];
      if (!member) return false;
      e.preventDefault();
      pick(member);
      return true;
    }
    return false;
  };

  const boxProps: Mentions['boxProps'] = on
    ? {
        role: 'combobox',
        'aria-autocomplete': 'list',
        'aria-expanded': open,
        'aria-controls': listId,
        ...(open && current >= 0 ? { 'aria-activedescendant': optionId(current) } : {}),
      }
    : {};

  const list = on ? (
    <div className="mention-pop" hidden={!open}>
      <ul id={listId} role="listbox" aria-label={t('roomMentionList')} className="mention-list">
        {options.map((m, i) => (
          <li
            key={m.id}
            id={optionId(i)}
            role="option"
            aria-selected={i === current}
            className="mention-option"
            // Keep focus (and the caret) in the box: pick on press, not on focus.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(m)}
            onMouseMove={() => i !== current && setActive(i)}
          >
            <PlanetDot color={m.avatar} />
            <span className="mention-name" dir="auto">
              {m.name}
            </span>
            {m.id === leadId && <span className="mention-lead">{t('roomMentionLead')}</span>}
          </li>
        ))}
      </ul>
      {open && options.length === 0 && (
        // The status below says it to screen readers; this is the same line for the eyes.
        <p className="mention-none" aria-hidden="true">
          {t('roomMentionNone')}
        </p>
      )}
      <p role="status" className="sr-only">
        {open ? (options.length > 0 ? fillTemplate(t('roomMentionCount'), { count: String(options.length) }) : t('roomMentionNone')) : ''}
      </p>
    </div>
  ) : null;

  return { boxProps, onKeyDown, sync, list };
}
