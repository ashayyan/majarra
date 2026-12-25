import { Fragment, useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { MajarraBridge } from '../bridge';
import type { FileViewRequest } from '../fileview/api';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { foldText } from '../palette/foldText';
import type { WorkTab } from '../shell/workPanelStore';
import { PlusIcon, type PlusIconName } from './plusIcons';
import './plusMenu.css';

export interface PlusEntry {
  id: string;
  label: string;
  icon: PlusIconName;
  /** A second, quieter line under the label. */
  hint?: string | undefined;
  /** Set for an on/off entry (a skill, an app, a panel): whether it is on now. */
  checked?: boolean | undefined;
  /** An on/off entry may leave the menu open, so several can be changed in one go. */
  keepOpen?: boolean | undefined;
  run: () => void;
}

/** The chat a package's entries are for (`<package>/plus.ts`). */
export interface PlusContext {
  bridge: MajarraBridge;
  /** null: a new chat, with nothing sent yet. */
  threadId: string | null;
  botId: string | null;
  roomId: string | null;
  /** A bot works in it now. */
  busy: boolean;
  openTab: (tab: WorkTab) => void;
  /** Shows a file or a sheet in the Files tab. */
  openFile: (request: FileViewRequest) => void;
  /** Changes the words in the message box. */
  setDraft: (change: (now: string) => string) => void;
  /** Web research for the next message. */
  setResearch: (on: boolean) => void;
  /** Opens the team picker. */
  pickTeam: () => void;
  /** Opens the saved prompts. */
  openPrompts: () => void;
  /** Opens the side chat. */
  openSide: () => void;
}

export interface PlusSection {
  id: string;
  label: string;
  entries: PlusEntry[];
  /** A line shown when the section has nothing to offer (no apps connected yet). */
  note?: string | undefined;
}

/** Past this many entries the menu offers a search box. */
export const PLUS_SEARCH_FROM = 8;

/** The sections with only the entries the search matches; empty sections drop out. */
export function filterSections(sections: readonly PlusSection[], query: string): PlusSection[] {
  const q = foldText(query.trim());
  if (q === '') return sections.filter((s) => s.entries.length > 0 || s.note !== undefined);
  return sections
    .map((s) => ({ ...s, entries: s.entries.filter((e) => foldText(`${e.label} ${e.hint ?? ''} ${s.label}`).includes(q)), note: undefined }))
    .filter((s) => s.entries.length > 0);
}

/**
 * The composer's "+" (composer, 2026-12-19): one menu with sections and icons for what can go with
 * a message (files, images, a folder, a link), where the chat works (a repository, its git copy),
 * and the skills and connected apps this chat uses. Menu button pattern: the arrows, Home and End
 * move, Enter or Space picks, Escape closes back to the button, and typing searches once the menu
 * is long.
 */
export function PlusMenu({ sections, name, onOpen }: { sections: readonly PlusSection[]; name: string; onOpen?: () => void }) {
  const t = useT();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const wasOpen = useRef(false);
  const total = sections.reduce((n, s) => n + s.entries.length, 0);
  const searchable = total >= PLUS_SEARCH_FROM;
  const shown = filterSections(sections, query);

  const entries = () => [...(listRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];

  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      if (searchable) searchRef.current?.focus();
      else entries()[0]?.focus();
      const onDown = (e: PointerEvent) => {
        if (!rootRef.current?.contains(e.target as Node | null)) setOpen(false);
      };
      document.addEventListener('pointerdown', onDown);
      return () => document.removeEventListener('pointerdown', onDown);
    }
    if (wasOpen.current) {
      wasOpen.current = false;
      const active = document.activeElement;
      if (active === null || active === document.body) buttonRef.current?.focus();
    }
    return undefined;
    // Focus moves only when the menu opens or closes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (total === 0 && sections.every((s) => s.note === undefined)) return null;

  const closeToButton = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  const onListKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const list = entries();
    const at = list.indexOf(document.activeElement as HTMLElement);
    let to = -1;
    if (e.key === 'ArrowDown') to = (at + 1) % list.length;
    else if (e.key === 'ArrowUp') {
      if (at <= 0 && searchable) {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      to = (at - 1 + list.length) % list.length;
    } else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = list.length - 1;
    else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeToButton();
      return;
    } else if (e.key === 'Tab') {
      setOpen(false);
      return;
    } else if (searchable && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && e.key !== ' ') {
      // Typing on an entry goes to the search.
      e.preventDefault();
      setQuery((q) => q + e.key);
      searchRef.current?.focus();
      return;
    }
    if (to < 0 || list.length === 0) return;
    e.preventDefault();
    list[to]?.focus();
  };

  const onSearchKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      entries()[0]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      entries().at(-1)?.focus();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      entries()[0]?.click();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (query !== '') setQuery('');
      else closeToButton();
    } else if (e.key === 'Tab') setOpen(false);
  };

  const pick = (entry: PlusEntry) => {
    if (!entry.keepOpen) setOpen(false);
    entry.run();
  };

  return (
    <div ref={rootRef} className="plus-menu">
      <button
        ref={buttonRef}
        id={`${id}-button`}
        type="button"
        className="btn btn-icon"
        aria-haspopup="menu"
        aria-label={name}
        title={name}
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        onClick={() => {
          if (!open) {
            setQuery('');
            onOpen?.();
          }
          setOpen((o) => !o);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            setQuery('');
            onOpen?.();
            setOpen(true);
          }
        }}
      >
        <LineIcon name="plus" />
      </button>
      {open && (
        <div className="plus-pop">
          {searchable && (
            <div className="plus-search">
              <PlusIcon name="search" />
              <input
                ref={searchRef}
                type="search"
                className="plus-search-input"
                dir="auto"
                value={query}
                placeholder={t('composerSearch')}
                aria-label={t('composerSearch')}
                aria-controls={`${id}-list`}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={onSearchKey}
              />
            </div>
          )}
          <div ref={listRef} id={`${id}-list`} role="menu" aria-labelledby={`${id}-button`} className="plus-list" onKeyDown={onListKey}>
            {shown.map((section, si) => (
              <Fragment key={section.id}>
                {si > 0 && <div role="separator" className="plus-sep" />}
                <div role="group" aria-labelledby={`${id}-${section.id}`} className="plus-section">
                  <div id={`${id}-${section.id}`} role="presentation" className="plus-section-label">
                    {section.label}
                  </div>
                  {section.entries.map((entry) => (
                    <button
                      key={entry.id}
                      type="button"
                      role={entry.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
                      aria-checked={entry.checked}
                      aria-describedby={entry.hint ? `${id}-${entry.id}-hint` : undefined}
                      tabIndex={-1}
                      className="plus-item"
                      data-entry={entry.id}
                      onClick={() => pick(entry)}
                    >
                      <PlusIcon name={entry.icon} />
                      <span className="plus-item-text">
                        <bdi className="plus-item-label" dir="auto">
                          {entry.label}
                        </bdi>
                        {entry.hint && (
                          // Read as the entry's description, not as part of its name.
                          <span id={`${id}-${entry.id}-hint`} className="plus-item-hint" aria-hidden="true">
                            {entry.hint}
                          </span>
                        )}
                      </span>
                      {entry.checked !== undefined && <span className="plus-check" aria-hidden="true" data-on={entry.checked || undefined} />}
                    </button>
                  ))}
                  {section.note && section.entries.length === 0 && <div role="presentation" className="plus-note">{section.note}</div>}
                </div>
              </Fragment>
            ))}
            {shown.length === 0 && (
              <div role="presentation" className="plus-note">
                {t('composerNoMatch')}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
