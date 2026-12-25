import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { MajarraBridge } from '../bridge';
import type { ChatHit } from '../chat/essentialsApi';
import { Snippet } from '../chat/Snippet';
import { useT, type MessageKey } from '../i18n';
import { fillTemplate } from '../galaxy/model';
import { LineIcon, type LineIconName } from '../icons/LineIcon';
import { PALETTE_KEYS, type Shortcut } from '../keymap/keymap';
import { Planet } from '../planets/Planet';
import type { PlanetColor } from '../planets/looks';
import { filterCommands } from './fuzzy';
import { BotTitle } from '../bots/BotTitle';
import { shortWhen } from '../shell/shortWhen';
import { useMinute } from '../shell/useMinute';
import { useChatSearch } from './useChatSearch';

export type PaletteGroup = 'create' | 'go' | 'actions' | 'settings' | 'bots' | 'rooms' | 'routines' | 'threads' | 'found';
export type PaletteIcon =
  | 'new'
  | 'composer'
  | 'settings'
  | 'stop'
  | 'thread'
  | 'memory'
  | 'usage'
  | 'logbook'
  | 'connections'
  | 'sky'
  | 'bot'
  | 'edit'
  | 'room'
  | 'routine'
  | 'document'
  | 'board'
  | 'library'
  | 'meeting'
  | 'skill'
  | 'trophy'
  | 'keys'
  | 'pipeline'
  | 'branch'
  | 'welcome'
  | 'god';

export interface PaletteCommand {
  id: string;
  group: PaletteGroup;
  icon: PaletteIcon;
  /** The row's text. Thread titles are user data and keep their own direction. */
  label: string;
  /** Other words that also find this row. */
  alt: readonly string[];
  shortcut?: Shortcut | null;
  /** One of many: listed once something is typed, not before. */
  whenAsked?: boolean;
  /** The kill switch wears the stop colour. */
  tone?: 'ember';
  /** P2-F2: a bot's row. The label is template + name; the name shows isolated. `planet` puts the bot itself beside the row. */
  bot?: { name: string; template: string; planet?: PlanetColor };
  /** What was said where the person's words were found, in a row of the chats themselves. */
  hit?: ChatHit;
  run: () => void;
}

/** The line icon beside each kind of row. */
const ICONS: Readonly<Record<PaletteIcon, LineIconName>> = {
  new: 'plus',
  composer: 'edit',
  settings: 'settings',
  stop: 'stop',
  thread: 'chat',
  memory: 'memory',
  usage: 'usage',
  logbook: 'logbook',
  connections: 'apps',
  sky: 'orbit',
  bot: 'planet',
  edit: 'edit',
  room: 'room',
  routine: 'routine',
  document: 'document',
  board: 'board',
  library: 'library',
  meeting: 'calendar',
  skill: 'spark',
  trophy: 'trophy',
  keys: 'key',
  pipeline: 'plan',
  branch: 'branch',
  welcome: 'help',
  god: 'shield',
};

const GROUPS: readonly { group: PaletteGroup; title: MessageKey }[] = [
  { group: 'create', title: 'paletteCreate' },
  { group: 'go', title: 'paletteGo' },
  { group: 'actions', title: 'paletteActions' },
  { group: 'settings', title: 'settingsTitle' },
  { group: 'bots', title: 'botsNav' },
  { group: 'rooms', title: 'roomsNav' },
  { group: 'routines', title: 'routinesNav' },
  { group: 'threads', title: 'threadsNav' },
];

const FOUND: (typeof GROUPS)[number] = { group: 'found', title: 'chatFound' };

interface CommandPaletteProps {
  commands: readonly PaletteCommand[];
  /** Finds the person's words in their chats too, under the commands. `open` shows the chat at the message. */
  chats?: { bridge: MajarraBridge; open: (hit: ChatHit) => void } | undefined;
  /** Asks the owner to unmount the palette. Focus is already back on the opener by then. */
  onClose: () => void;
}

/**
 * Command palette (UX-5, docs/UX.md §3): a modal dialog holding a combobox and its listbox (WAI-ARIA
 * APG "combobox with listbox popup"). Focus stays in the text field; arrows move the active option
 * (aria-activedescendant), Enter runs it, Esc closes. Mount it only while open: it remembers what
 * had focus when it mounted and gives focus back on close, before the chosen command runs.
 */
export function CommandPalette({ commands, chats, onClose }: CommandPaletteProps) {
  const t = useT();
  const titleId = useId();
  const listId = useId();
  const statusId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  useLayoutEffect(() => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    inputRef.current?.focus();
  }, []);

  // What was said in the chats comes last.
  const search = useChatSearch(chats?.bridge ?? null, query);
  const inChats = search.state === 'ready' && search.hits.length > 0;
  const shown = useMemo(() => filterCommands(commands, query, inChats), [commands, query, inChats]);
  // With a query, the group holding the best match comes first, so Enter runs the best match.
  const order = useMemo(() => {
    if (query.trim() === '') return GROUPS;
    const first = (g: PaletteGroup) => {
      const i = shown.findIndex((c) => c.group === g);
      return i < 0 ? Infinity : i;
    };
    return [...GROUPS].sort((a, b) => first(a.group) - first(b.group));
  }, [shown, query]);
  // Rows in screen order: grouped, best match first within a group.
  const named = useMemo(() => order.flatMap(({ group }) => shown.filter((c) => c.group === group)), [order, shown]);
  // A chat whose name alone matches is in the rows above already.
  const found: PaletteCommand[] = search.hits
    .filter((hit) => hit.messageId !== null || !named.some((c) => c.id === `thread-${hit.threadId}`))
    .map((hit) => ({ id: `${hit.threadId}-${hit.messageId ?? 'title'}`, group: 'found', icon: 'thread', label: hit.title, alt: [], hit, run: () => chats?.open(hit) }));
  const rows = [...named, ...found];
  const now = useMinute();
  const current = rows.length > 0 ? Math.min(active, rows.length - 1) : -1;
  const optionId = (i: number) => `${listId}-opt-${i}`;

  const close = (then?: () => void) => {
    opener.current?.focus();
    onClose();
    then?.();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const step = (by: number) => {
      e.preventDefault();
      if (rows.length > 0) setActive((current + by + rows.length) % rows.length);
    };
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown') step(1);
    else if (e.key === 'ArrowUp') step(-1);
    else if (e.key === 'Enter') {
      e.preventDefault();
      const command = rows[current];
      if (command) close(command.run);
    } else if (e.key === 'Escape' || (e.ctrlKey && !e.shiftKey && !e.altKey && e.code === 'KeyK')) {
      e.preventDefault();
      close();
    } else if (e.key === 'Tab') {
      // The text field is the dialog's only tab stop: Tab stays in it.
      e.preventDefault();
    } else {
      return;
    }
    // Handled here: the app keymap must not see it too (Esc would cancel a run).
    e.stopPropagation();
  };

  let index = 0;
  const groups: ReactNode[] = [];
  for (const { group, title } of [...order, FOUND]) {
    const members = rows.filter((c) => c.group === group);
    if (members.length === 0) continue;
    groups.push(
      <li key={group} role="presentation" className="palette-group">
        {/* The group's name is on the group itself; this is its visible twin. */}
        <div className="palette-group-title" aria-hidden="true">
          {t(title)}
        </div>
        <ul role="group" aria-label={t(title)} className="palette-options">
          {members.map((command) => {
            const i = index++;
            return (
              <Option
                key={command.id}
                id={optionId(i)}
                command={command}
                query={query}
                now={now}
                selected={i === current}
                onPoint={() => setActive(i)}
                onPick={() => close(command.run)}
              />
            );
          })}
        </ul>
      </li>,
    );
  }

  return createPortal(
    <div className="palette-layer">
      <div className="palette-backdrop" data-testid="palette-backdrop" onClick={() => close()} />
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="palette" onKeyDown={onKeyDown}>
        <div className="palette-panel">
          <h2 id={titleId} className="sr-only">
            {t('paletteTitle')}
          </h2>
          <div className="palette-search">
            <LineIcon name="search" className="palette-search-mark" />
            <input
              ref={inputRef}
              className="palette-input"
              type="text"
              role="combobox"
              dir="auto"
              autoComplete="off"
              spellCheck={false}
              aria-label={t('paletteTitle')}
              aria-describedby={statusId}
              aria-expanded="true"
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={current >= 0 ? optionId(current) : undefined}
              placeholder={t('palettePlaceholder')}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
            />
          </div>
          <ul id={listId} role="listbox" aria-labelledby={titleId} className="palette-list">
            {groups}
          </ul>
          {(search.state === 'looking' || search.state === 'failed') && found.length === 0 && (
            <p className="palette-empty">{t(search.state === 'failed' ? 'chatFoundFailed' : 'chatFoundLooking')}</p>
          )}
          {rows.length === 0 && (search.state === 'idle' || search.state === 'ready') && (
            <p className="palette-empty">{fillTemplate(t('paletteEmpty'), { query: query.trim() })}</p>
          )}
          <p id={statusId} role="status" className="sr-only">
            {fillTemplate(t('paletteCount'), { count: String(rows.length) })}
          </p>
          <footer className="palette-foot" aria-hidden="true">
            <Hint keys={PALETTE_KEYS.move} word={t('paletteHintMove')} />
            <Hint keys={PALETTE_KEYS.run} word={t('paletteHintRun')} />
            <Hint keys={PALETTE_KEYS.close} word={t('paletteHintClose')} />
          </footer>
        </div>
      </div>
    </div>,
    document.body,
  );
}

interface OptionProps {
  id: string;
  command: PaletteCommand;
  query: string;
  now: number;
  selected: boolean;
  onPoint: () => void;
  onPick: () => void;
}

function Option({ id, command, query, now, selected, onPoint, onPick }: OptionProps) {
  const t = useT();
  const ref = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => {
    if (selected) ref.current?.scrollIntoView?.({ block: 'nearest' });
  }, [selected]);
  return (
    <li
      ref={ref}
      id={id}
      role="option"
      aria-selected={selected}
      aria-keyshortcuts={command.shortcut?.aria}
      data-tone={command.tone}
      className="palette-option"
      onPointerMove={selected ? undefined : onPoint}
      // Keep focus in the text field while the pointer picks.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onPick}
    >
      <span className="palette-icon" data-icon={command.icon} aria-hidden="true">
        {command.bot?.planet ? <Planet color={command.bot.planet} size={20} reducedMotion /> : <LineIcon name={ICONS[command.icon]} />}
      </span>
      <span className="palette-label" data-hit={command.hit && ''}>
        {command.hit ? (
          <FoundWords hit={command.hit} query={query} />
        ) : command.bot ? (
          <BotTitle template={command.bot.template} name={command.bot.name} />
        ) : command.group === 'threads' ? (
          <bdi>{command.label}</bdi>
        ) : (
          command.label
        )}
      </span>
      {command.shortcut && <Keys keys={command.shortcut.keys} />}
      {command.hit && (
        <span className="palette-when">
          {command.hit.archived && <span className="tag">{t('chatFoundArchived')}</span>}
          <time dateTime={command.hit.at}>{shortWhen(command.hit.at, now)}</time>
        </span>
      )}
    </li>
  );
}

/** A chat where the words were found: its name, and what was said there. */
function FoundWords({ hit, query }: { hit: ChatHit; query: string }) {
  const t = useT();
  return (
    <>
      <bdi className="palette-found-chat">{hit.title}</bdi>
      {hit.messageId !== null && (
        <span className="palette-found-words" dir="auto">
          {hit.role === 'user' && `${t('chatFoundYou')}: `}
          <Snippet text={hit.snippet} words={query} />
        </span>
      )}
    </>
  );
}

/** Key caps, one for each key to press. */
export function Keys({ keys }: { keys: readonly string[] }) {
  return (
    <span className="keys">
      {keys.map((key) => (
        <kbd key={key}>{key}</kbd>
      ))}
    </span>
  );
}

function Hint({ keys, word }: { keys: readonly string[]; word: string }) {
  return (
    <span className="palette-hint">
      <Keys keys={keys} />
      {word}
    </span>
  );
}
