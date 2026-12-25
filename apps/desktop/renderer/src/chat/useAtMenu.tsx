import { useEffect, useId, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { listThreads, type MajarraBridge, type ThreadSummary } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { LineIcon, type LineIconName } from '../icons/LineIcon';
import { foldText } from '../palette/foldText';
import { mentionAt } from '../rooms/mentions';
import { attachChat, attachFile, findFiles, type FoundFile } from './essentialsApi';
import { atLevel, sameModel, type ModelChoice } from './modelChoice';
import type { Attachments } from './useAttachments';
import { useModelOptions } from './useModelOptions';

/** The most of one kind on show; more of the name finds the rest. */
const SHOWN = 5;
/** How long the typing rests before main looks for files. */
const REST_MS = 120;

interface AtItem {
  id: string;
  group: string;
  icon: LineIconName;
  label: string;
  run: () => void;
}

interface AtMenuInput {
  bridge: MajarraBridge | null;
  /** False: "@" is only a letter here. */
  on: boolean;
  threadId: string | null;
  botId: string | null;
  draft: string;
  setDraft: (text: string) => void;
  boxRef: RefObject<HTMLTextAreaElement | null>;
  /** Null where nothing can go with the message. */
  attach: Attachments | null;
  choice: ModelChoice;
  /** Null where a pick would change nothing: a team's roles have their own models. */
  onModel: ((next: ModelChoice) => void) | null;
}

export interface AtMenu {
  boxProps: { 'aria-autocomplete'?: 'list'; 'aria-controls'?: string; 'aria-activedescendant'?: string };
  /** Call from the box's onKeyDown first; true when the key was used here. */
  onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => boolean;
  /** Call after the text or the cursor moved. */
  sync: (text: string, caret: number) => void;
  list: ReactNode;
}

const NOTHING: { files: readonly FoundFile[]; chats: readonly ThreadSummary[] } = { files: [], chats: [] };

/**
 * "@" in a chat with one bot or none: a file of this chat, another chat, or a model, by its name. A file
 * or a chat goes along with the message, a model is the chat's from now on, and the "@" leaves the box.
 * The box stays a text box, as with "/" and with a room's names: the focus stays in it. Where nothing
 * fits there is no list, and "@" is a letter like any other.
 */
export function useAtMenu({ bridge, on, threadId, botId, draft, setDraft, boxRef, attach, choice, onModel }: AtMenuInput): AtMenu {
  const t = useT();
  const id = useId();
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [{ files, chats }, setFound] = useState(NOTHING);
  const { options, look } = useModelOptions(bridge, botId, choice);

  const at = on ? mentionAt(draft, Math.min(caret, draft.length)) : null;
  const typing = at !== null && at.start !== dismissed;
  const query = typing ? at.query : null;
  const canAttach = attach !== null;

  // What there is to pick from is read once the "@" is typed; the files again as their name grows.
  useEffect(() => {
    if (!bridge || !typing) return undefined;
    let live = true;
    look();
    if (canAttach) {
      void listThreads(bridge).then((r) => {
        if (live && r.ok) setFound((now) => ({ ...now, chats: r.threads }));
      });
    }
    return () => {
      live = false;
      setFound(NOTHING);
    };
  }, [bridge, typing, canAttach, look]);
  useEffect(() => {
    if (!bridge || query === null || threadId === null || !canAttach) return undefined;
    let live = true;
    const timer = setTimeout(
      () =>
        void findFiles(bridge, threadId, query).then((r) => {
          if (live && r.ok) setFound((now) => ({ ...now, files: r.data }));
        }),
      REST_MS,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [bridge, query, threadId, canAttach]);

  const items: AtItem[] = [];
  if (bridge && query !== null) {
    const words = foldText(query.trim());
    const fits = (name: string) => foldText(name).includes(words);
    if (attach) {
      const inChat = threadId;
      if (inChat !== null)
        for (const f of files.filter((x) => fits(x.name)).slice(0, SHOWN))
          items.push({ id: `file:${f.ref}`, group: t('chatAtFiles'), icon: 'file', label: f.name, run: () => void attach.take(() => attachFile(bridge, inChat, f.ref)) });
      for (const c of chats.filter((x) => x.id !== threadId && fits(x.title)).slice(0, SHOWN))
        items.push({ id: `chat:${c.id}`, group: t('chatAtChats'), icon: 'chat', label: c.title, run: () => void attach.take(() => attachChat(bridge, c.id)) });
    }
    for (const o of (onModel ? options : []).filter((x) => !sameModel(x.choice, choice, botId !== null) && fits(x.label)).slice(0, SHOWN))
      items.push({ id: `model:${o.choice.engine ?? ''}:${o.choice.model}`, group: t('chatAtModels'), icon: 'planet', label: o.label, run: () => onModel?.(atLevel(o.choice, choice.effort, botId !== null)) });
  }
  const open = items.length > 0;
  const current = Math.min(active, items.length - 1);
  const groups = [...new Set(items.map((x) => x.group))];

  const pick = (item: AtItem) => {
    if (!at) return;
    const end = Math.min(caret, draft.length);
    setDraft(draft.slice(0, at.start) + draft.slice(end).replace(at.start === 0 || draft[at.start - 1] === ' ' ? /^ / : '', ''));
    setCaret(at.start);
    setActive(0);
    boxRef.current?.focus();
    item.run();
  };

  return {
    sync: (text, next) => {
      setCaret(next);
      const found = on ? mentionAt(text, next) : null;
      if (found?.start !== at?.start || found?.query !== at?.query) setActive(0);
      if (dismissed !== null && found?.start !== dismissed) setDismissed(null);
    },
    onKeyDown: (e) => {
      if (!open || !at || e.nativeEvent.isComposing || e.keyCode === 229) return false;
      if (e.key === 'Escape') {
        e.preventDefault();
        // Escape in a chat also stops a reply.
        e.stopPropagation();
        setDismissed(at.start);
        return true;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setActive((current + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length);
        return true;
      }
      const item = items[current];
      if ((e.key !== 'Enter' && e.key !== 'Tab') || e.shiftKey || !item) return false;
      e.preventDefault();
      pick(item);
      return true;
    },
    boxProps: open ? { 'aria-autocomplete': 'list', 'aria-controls': id, 'aria-activedescendant': `${id}-${String(current)}` } : {},
    list: open ? (
      <div className="mention-pop">
        <div id={id} role="listbox" aria-label={t('chatAtLabel')} className="mention-list">
          {groups.map((group) => (
            <div key={group} role="group" aria-label={group}>
              <div aria-hidden="true" className="pick-group">
                {group}
              </div>
              {items.map(
                (item, i) =>
                  item.group === group && (
                    <div
                      key={item.id}
                      id={`${id}-${String(i)}`}
                      ref={(el) => {
                        if (i === current) el?.scrollIntoView?.({ block: 'nearest' });
                      }}
                      role="option"
                      aria-selected={i === current}
                      className="mention-option"
                      // The focus and the cursor stay in the box.
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => pick(item)}
                      onMouseMove={() => i !== current && setActive(i)}
                    >
                      <LineIcon name={item.icon} size={16} />
                      <span className="mention-name" dir="auto">
                        {item.label}
                      </span>
                    </div>
                  ),
              )}
            </div>
          ))}
        </div>
        <p role="status" className="sr-only">
          {fillTemplate(t('chatAtCount'), { count: String(items.length) })}
        </p>
      </div>
    ) : null,
  };
}
