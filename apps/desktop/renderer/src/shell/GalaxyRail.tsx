import { createContext, useContext, useEffect, useId, useState, type ReactNode } from 'react';
import { useLocale, useT, type Locale, type MessageKey } from '../i18n';
import { MAX_BOTS } from '../bridge';
import { Constellation, Orbit, Planet, SaduBand, Suhail } from '../sprites';
import { LineIcon, type LineIconName } from '../icons/LineIcon';
import type { Token } from '../sprites/art';
import { ACTIVITY_WORD, fillTemplate, roomMembers, type BotState, type BotView, type RoomView } from '../galaxy/model';
import type { RoutineRunStatus } from '../bridge';
import { RoutineMark, type RoutineTarget } from '../routines/RoutineMark';
import { formatWhen } from '../routines/schedule';
import { SHORTCUTS } from '../keymap/keymap';
import { Keys } from '../palette/CommandPalette';
import { useFolded } from './useFolded';
import { useHiddenBots } from './hiddenBots';

const STATE_WORD: Record<BotState, MessageKey> = {
  idle: 'botStateIdle',
  thinking: 'botStateThinking',
  waiting: 'botStateWaiting',
  error: 'botStateError',
};

const LIST_FORMAT: Record<Locale, Intl.ListFormat> = {
  ar: new Intl.ListFormat('ar', { type: 'conjunction', style: 'long' }),
  en: new Intl.ListFormat('en', { type: 'conjunction', style: 'long' }),
};

interface GalaxyRailProps {
  bots: readonly BotView[];
  rooms: readonly RoomView[];
  /** The thread list, shown under the galaxy. */
  children?: ReactNode;
  /** P2-F3: the Sun opens the memory panel (what Majarra remembers about you). Without it the Sun is plain. */
  onOpenMemory?: () => void;
  /** The memory panel is open (aria-expanded on the Sun). */
  memoryOpen?: boolean;
  /** P2-F2: bots can be made and edited (the app bridge is there). Without these the rows are plain. */
  botActions?: BotActions;
  /** P2-F2: rooms can be made, edited and chatted in. Without these the rows are plain. */
  roomActions?: RoomActions;
  /** P5-F4: routines from routine.list. Without actions (no app bridge) the section is not shown. */
  routines?: readonly RoutineView[];
  routineActions?: RoutineActions;
  /** UX-9: search, New chat and the places at the rail's foot (DESIGN.md §4). */
  nav?: RailNav;
  /** Sections fold only where their titles show: the wide rail and the drawer (default true). */
  foldable?: boolean;
}

export type RailPlace = 'usage' | 'trophies' | 'connections' | 'settings';

export interface RailNav {
  /** Opens the command palette, which is also the search. */
  onSearch: () => void;
  searchOpen?: boolean;
  onNewChat?: (() => void) | undefined;
  places?: Partial<Record<RailPlace, () => void>>;
  /** The screen on show, marked aria-current in the foot. */
  current?: string;
}

const PLACE_NAME: Readonly<Record<RailPlace, MessageKey>> = {
  usage: 'usageTitle',
  trophies: 'trophiesTitle',
  connections: 'connTitle',
  settings: 'settingsTitle',
};

const PLACE_ICON: Readonly<Record<RailPlace, LineIconName>> = {
  usage: 'bars',
  trophies: 'trophy',
  connections: 'conn',
  settings: 'gear',
};

/** A routine as the rail shows it (P5-F4). */
export interface RoutineView {
  id: string;
  /** The person's own name for it (user data). */
  name: string;
  enabled: boolean;
  /** Its bot's planet or its room's stars; 'none' when that bot or room is gone. */
  target: RoutineTarget;
  /** The bot's or room's name; null when it is gone. */
  targetName: string | null;
  /** Next scheduled time (ISO); null when paused or a one-shot already ran. */
  nextRunAt: string | null;
  lastStatus: RoutineRunStatus | null;
}

export interface RoutineActions {
  onAdd: () => void;
  onEdit: (routineId: string) => void;
  /** Polite line after a create, an edit or a delete. */
  status?: string;
  /** The routine whose editor is open, or 'new'. */
  open?: string | null;
}

/** Last outcomes the rail marks quietly: a failed run, a missed time, a limit that held it back. */
const LAST_MARK: Partial<Record<RoutineRunStatus, { key: MessageKey; tone: 'ember' | 'muted' }>> = {
  error: { key: 'routineLastFailed', tone: 'ember' },
  missed: { key: 'routineLastMissed', tone: 'muted' },
  refused: { key: 'routineLastCapped', tone: 'muted' },
};

export interface RoomActions {
  onAdd: () => void;
  onEdit: (roomId: string) => void;
  onChat: (roomId: string) => void;
  /** Polite line after a create, an edit or a delete. */
  status?: string;
  /** The room whose editor is open, or 'new'. */
  open?: string | null;
}

export interface BotActions {
  /** Open the editor for a new bot. Not called while the sky is full (MAX_BOTS). */
  onAdd: () => void;
  onEdit: (botId: string) => void;
  onChat: (botId: string) => void;
  /** Polite line after a create, an edit or a delete. */
  status?: string;
  /** The bot whose editor is open, or 'new'. */
  open?: string | null;
}

/**
 * Galaxy rail (UX.md §2), on the inline-start side: you as the Sun, your bots as planets on a
 * stepped orbit line, rooms as constellations, then the threads. With bot actions (P2-F2) a
 * bot row opens its editor and its speech bubble starts a new chat with it; the head counts the
 * planets ("3 of 8") and adds one. Rooms are not pickable until P2-B2.
 */
export function GalaxyRail({
  bots,
  rooms,
  children,
  onOpenMemory,
  memoryOpen = false,
  botActions,
  roomActions,
  routines = [],
  routineActions,
  nav,
  foldable = true,
}: GalaxyRailProps) {
  const t = useT();
  const sun = (
    <>
      <Suhail scale={3} />
      <span className="rail-sun-name">{t('galaxyYou')}</span>
    </>
  );
  return (
    <FoldableContext.Provider value={foldable}>
    <nav className="rail" aria-label={t('galaxyNav')}>
      {nav && <RailTop nav={nav} />}
      <div className="rail-galaxy">
        {onOpenMemory ? (
          // The name starts with the visible word, so voice control finds it by "You".
          <button
            type="button"
            className="rail-sun rail-sun--button"
            aria-label={t('memoryOpenYou')}
            aria-haspopup="dialog"
            aria-expanded={memoryOpen}
            title={t('memoryOpenYou')}
            onClick={onOpenMemory}
          >
            {sun}
          </button>
        ) : (
          <div className="rail-sun">{sun}</div>
        )}
        <BotOrbit bots={bots} actions={botActions} />
        {(rooms.length > 0 || roomActions) && <RoomList rooms={rooms} bots={bots} actions={roomActions} />}
        {routineActions && <RoutineList routines={routines} actions={routineActions} />}
      </div>
      <div className="rail-threads">{children}</div>
      {nav?.places && <RailPlaces nav={nav} places={nav.places} />}
    </nav>
    </FoldableContext.Provider>
  );
}

/** The rail's head: search (the palette) and New chat, the two things a person starts from. */
function RailTop({ nav }: { nav: RailNav }) {
  const t = useT();
  return (
    <div className="rail-top">
      <button
        type="button"
        className="rail-search"
        aria-haspopup="dialog"
        aria-expanded={nav.searchOpen ?? false}
        aria-keyshortcuts={SHORTCUTS.palette.aria}
        onClick={nav.onSearch}
      >
        <LineIcon name="search" />
        {/* UX-14 (axe label-content-name-mismatch): the name is the visible words; the keycaps are
            said once, by aria-keyshortcuts, so they stay out of the name. */}
        <span className="rail-search-label">{t('railSearch')}</span>
        <span aria-hidden="true">
          <Keys keys={SHORTCUTS.palette.keys} />
        </span>
      </button>
      {nav.onNewChat && (
        <button type="button" className="rail-new-chat" onClick={nav.onNewChat}>
          <LineIcon name="plus" />
          {t('chatNew')}
        </button>
      )}
    </div>
  );
}

/** The rail's foot: Usage, Trophies, Connected apps and Settings, pinned under the lists. */
function RailPlaces({ nav, places }: { nav: RailNav; places: Partial<Record<RailPlace, () => void>> }) {
  const t = useT();
  const shown = (Object.keys(PLACE_NAME) as RailPlace[]).filter((p) => places[p]);
  if (shown.length === 0) return null;
  return (
    <ul className="rail-places" aria-label={t('railPlacesNav')}>
      {shown.map((place) => (
        <li key={place}>
          <button
            type="button"
            className="rail-place"
            aria-current={nav.current === place ? 'page' : undefined}
            onClick={places[place]}
          >
            <LineIcon name={PLACE_ICON[place]} />
            {t(PLACE_NAME[place])}
          </button>
        </li>
      ))}
    </ul>
  );
}

const FoldableContext = createContext(true);

/** A section's fold, saved on this device; off where the titles are hidden (compact and narrow rails). */
function useRailFold(section: string): [boolean, () => void] {
  const foldable = useContext(FoldableContext);
  const [folded, toggle] = useFolded(section);
  return [foldable && folded, toggle];
}

/** A section title that folds its section where it can; elsewhere a plain title with no tab stop. */
function FoldHeading({ id, label, folded, onToggle }: { id: string; label: string; folded: boolean; onToggle: () => void }) {
  const foldable = useContext(FoldableContext);
  if (!foldable) {
    return (
      <h2 id={id} className="rail-heading">
        {label}
      </h2>
    );
  }
  return (
    <h2 id={id} className="rail-heading">
      <button type="button" className="rail-fold" aria-expanded={!folded} onClick={onToggle}>
        {label}
        <LineIcon name="chevron" className="rail-fold-mark" />
      </button>
    </h2>
  );
}

function BotOrbit({ bots, actions }: { bots: readonly BotView[]; actions?: BotActions | undefined }) {
  const t = useT();
  const headingId = useId();
  const [folded, toggleFold] = useRailFold('bots');
  const fullId = useId();
  const full = bots.length >= MAX_BOTS;
  const count = { count: String(bots.length), max: String(MAX_BOTS) };
  // GU-2: bots the person tucked away (only where the rail has actions: the app, not a fixture sky).
  const { hidden } = useHiddenBots();
  const shown = actions ? bots.filter((bot) => !hidden.has(bot.id)) : bots;
  const tucked = actions ? bots.filter((bot) => hidden.has(bot.id)) : [];
  return (
    <section className="rail-section rail-bots" aria-labelledby={headingId} data-folded={folded || undefined}>
      <div className="rail-bots-head">
        <FoldHeading id={headingId} label={t('botsNav')} folded={folded} onToggle={toggleFold} />
        {actions && (
          <>
            <span className="rail-bots-count num-small" aria-label={fillTemplate(t('botsCountLabel'), count)}>
              {fillTemplate(t('botsCount'), count)}
            </span>
            {bots.length > 0 && (
              // At the limit the button stays reachable and says why it does nothing.
              <button
                type="button"
                className="btn btn-ghost btn-small rail-bot-add"
                data-bot-add=""
                aria-disabled={full || undefined}
                aria-describedby={full ? fullId : undefined}
                aria-haspopup="dialog"
                aria-expanded={actions.open === 'new'}
                title={full ? t('botsFull') : t('botNew')}
                onClick={full ? undefined : actions.onAdd}
              >
                <LineIcon name="plus" />
                <span className="rail-bot-add-label">{t('botNew')}</span>
              </button>
            )}
          </>
        )}
      </div>
      {actions && full && (
        <p id={fullId} className="rail-bots-full">
          {t('botsFull')}
        </p>
      )}
      {bots.length === 0 ? (
        <div className="galaxy-empty">
          <Orbit className="galaxy-empty-orbit" radius={9} scale={2} reach={8} spinning={false} />
          <p className="galaxy-empty-text">{actions ? t('noBotsHint') : t('galaxyNoBots')}</p>
          {actions && (
            <button
              type="button"
              className="btn btn-primary btn-small galaxy-empty-add"
              data-bot-add=""
              aria-haspopup="dialog"
              aria-expanded={actions.open === 'new'}
              onClick={actions.onAdd}
            >
              {t('addFirstBot')}
            </button>
          )}
          <SaduBand scale={2} rows={1} />
        </div>
      ) : shown.length === 0 ? null : (
        <ul className="orbit-list" aria-labelledby={headingId}>
          {shown.map((bot) => {
            const word = t(bot.activity ? ACTIVITY_WORD[bot.activity] : STATE_WORD[bot.state]);
            const planet = (
              // The row says the name and state in words; the planet repeats it in pictures.
              <span className="orbit-planet" aria-hidden="true">
                {bot.state === 'idle' ? (
                  <Planet color={bot.color} scale={2} activity={bot.activity} />
                ) : (
                  <Planet color={bot.color} scale={2} state={bot.state} label={word} activity={bot.activity} />
                )}
              </span>
            );
            const text = (
              <span className="orbit-text">
                {/* dir=auto: a name cut short loses its own end, whatever the UI language. */}
                <span className="bot-name" dir="auto">
                  {bot.name}
                </span>
                <span className="bot-state">
                  <span className="state-dot" aria-hidden="true" />
                  {word}
                </span>
              </span>
            );
            const title = fillTemplate(t('botTitle'), { name: bot.name, state: word });
            return (
              <li
                key={bot.id}
                className={actions ? 'orbit-bot orbit-bot--actions' : 'orbit-bot'}
                data-state={bot.state}
                // Compact rail shows planets only: the tooltip still says name and state in words.
                title={actions ? undefined : title}
              >
                {actions ? (
                  <>
                    {/* The name starts the label, so voice control finds the row by what it shows. */}
                    <button
                      type="button"
                      className="orbit-pick"
                      aria-label={fillTemplate(t('botRowLabel'), { name: bot.name, state: word })}
                      aria-haspopup="dialog"
                      aria-expanded={actions.open === bot.id}
                      title={title}
                      onClick={() => actions.onEdit(bot.id)}
                    >
                      {planet}
                      {text}
                    </button>
                    <button
                      type="button"
                      className="orbit-chat"
                      aria-label={fillTemplate(t('botChatWith'), { name: bot.name })}
                      title={fillTemplate(t('botChatWith'), { name: bot.name })}
                      onClick={() => actions.onChat(bot.id)}
                    >
                      <LineIcon name="chat" />
                    </button>
                  </>
                ) : (
                  <>
                    {planet}
                    {text}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {tucked.length > 0 && <HiddenBots bots={tucked} />}
      {actions && (
        <p role="status" className="rail-bots-status">
          {actions.status}
        </p>
      )}
    </section>
  );
}

/** GU-2: the bots hidden from the rail, folded under one button; each comes back with Show. */
function HiddenBots({ bots }: { bots: readonly BotView[] }) {
  const t = useT();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const { show } = useHiddenBots();
  return (
    <div className="rail-hidden-bots">
      <button
        type="button"
        className="btn btn-ghost btn-small rail-hidden-toggle"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((was) => !was)}
      >
        {fillTemplate(t('botsHiddenToggle'), { count: String(bots.length) })}
      </button>
      <div id={listId} className="rail-hidden-list" hidden={!open}>
        {open && (
          <>
            <p className="rail-hidden-hint">{t('botsHiddenHint')}</p>
            <ul className="rail-hidden-rows">
              {bots.map((bot) => (
                <li key={bot.id} className="rail-hidden-row">
                  <span className="rail-hidden-planet" aria-hidden="true">
                    <Planet color={bot.color} scale={2} />
                  </span>
                  <span className="bot-name" dir="auto">
                    {bot.name}
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-small rail-hidden-show"
                    aria-label={fillTemplate(t('botShowLabel'), { name: bot.name })}
                    onClick={() => show(bot.id)}
                  >
                    {t('botShow')}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}

function RoomList({
  rooms,
  bots,
  actions,
}: {
  rooms: readonly RoomView[];
  bots: readonly BotView[];
  actions?: RoomActions | undefined;
}) {
  const t = useT();
  const locale = useLocale();
  const headingId = useId();
  const [folded, toggleFold] = useRailFold('rooms');
  return (
    <section className="rail-section rail-rooms" aria-labelledby={headingId} data-folded={folded || undefined}>
      <div className="rail-bots-head rail-rooms-head">
        <FoldHeading id={headingId} label={t('roomsNav')} folded={folded} onToggle={toggleFold} />
        {actions && (
          <button
            type="button"
            className="btn btn-ghost btn-small rail-bot-add rail-room-add"
            data-room-add=""
            aria-haspopup="dialog"
            aria-expanded={actions.open === 'new'}
            title={t('roomNew')}
            onClick={actions.onAdd}
          >
            <LineIcon name="plus" />
            <span className="rail-bot-add-label">{t('roomNew')}</span>
          </button>
        )}
      </div>
      {rooms.length === 0 ? (
        actions && <p className="rail-rooms-empty">{t('roomsEmpty')}</p>
      ) : (
        <ul className="room-list" aria-labelledby={headingId}>
          {rooms.map((room) => {
            const members = roomMembers(room, bots);
            const stars = members.map((b): Token => `var(--art-${b.color})`);
            const body = (
              <>
                <Constellation stars={stars} scale={2} />
                <span className="room-text">
                  <span className="room-name" dir="auto">
                    {room.name}
                  </span>
                  <span className="room-members">
                    {/* Each name keeps its own direction inside the UI's list words. */}
                    {LIST_FORMAT[locale]
                      .formatToParts(members.map((b) => b.name))
                      .map((part, i) => (part.type === 'element' ? <bdi key={i}>{part.value}</bdi> : part.value))}
                  </span>
                </span>
              </>
            );
            return (
              <li
                key={room.id}
                className={actions ? 'room room--actions' : 'room'}
                title={actions ? undefined : room.name}
              >
                {actions ? (
                  <>
                    <button
                      type="button"
                      className="room-pick"
                      aria-label={fillTemplate(t('roomRowLabel'), { name: room.name })}
                      aria-haspopup="dialog"
                      aria-expanded={actions.open === room.id}
                      title={room.name}
                      onClick={() => actions.onEdit(room.id)}
                    >
                      {body}
                    </button>
                    {members.length > 0 && (
                      <button
                        type="button"
                        className="orbit-chat room-chat"
                        aria-label={fillTemplate(t('roomChatIn'), { name: room.name })}
                        title={fillTemplate(t('roomChatIn'), { name: room.name })}
                        onClick={() => actions.onChat(room.id)}
                      >
                        <LineIcon name="chat" />
                      </button>
                    )}
                  </>
                ) : (
                  body
                )}
              </li>
            );
          })}
        </ul>
      )}
      {actions && (
        <p role="status" className="rail-bots-status">
          {actions.status}
        </p>
      )}
    </section>
  );
}

/** Re-render every minute, so "in 12 minutes" stays true. */
function useMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/**
 * P5-F4: routines as comets on their orbits. Each row opens its editor; it says the target and
 * the next run in plain words. A paused routine is dim and says so; a failed, missed or capped
 * last run wears a quiet dot, said in words to screen readers and the tooltip.
 */
function RoutineList({ routines, actions }: { routines: readonly RoutineView[]; actions: RoutineActions }) {
  const t = useT();
  const locale = useLocale();
  const headingId = useId();
  const [folded, toggleFold] = useRailFold('routines');
  const rowId = useId();
  const now = useMinute();
  return (
    <section className="rail-section rail-routines" aria-labelledby={headingId} data-folded={folded || undefined}>
      <div className="rail-bots-head rail-rooms-head rail-routines-head">
        <FoldHeading id={headingId} label={t('routinesNav')} folded={folded} onToggle={toggleFold} />
        <button
          type="button"
          className="btn btn-ghost btn-small rail-bot-add rail-routine-add"
          data-routine-add=""
          aria-haspopup="dialog"
          aria-expanded={actions.open === 'new'}
          title={t('routineNew')}
          onClick={actions.onAdd}
        >
          <LineIcon name="plus" />
          <span className="rail-bot-add-label">{t('routineNew')}</span>
        </button>
      </div>
      {routines.length === 0 ? (
        <p className="rail-rooms-empty rail-routines-empty">{t('routinesEmpty')}</p>
      ) : (
        <ul className="room-list routine-list" aria-labelledby={headingId}>
          {routines.map((routine, i) => {
            const at = routine.nextRunAt === null ? Number.NaN : Date.parse(routine.nextRunAt);
            const when = !routine.enabled
              ? t('routinePaused')
              : Number.isFinite(at)
                ? formatWhen(at, locale, now)
                : t('routineNoNextRun');
            const mark = routine.lastStatus ? LAST_MARK[routine.lastStatus] : undefined;
            const detailsId = `${rowId}-${i}`;
            const target = routine.targetName ?? t('routineTargetMissing');
            return (
              <li key={routine.id} className="routine" data-enabled={routine.enabled}>
                <button
                  type="button"
                  className="room-pick routine-pick"
                  aria-label={fillTemplate(t('routineRowLabel'), { name: routine.name })}
                  aria-describedby={detailsId}
                  aria-haspopup="dialog"
                  aria-expanded={actions.open === routine.id}
                  title={[routine.name, target, when, mark ? t(mark.key) : ''].filter(Boolean).join(' · ')}
                  onClick={() => actions.onEdit(routine.id)}
                >
                  <RoutineMark target={routine.target} enabled={routine.enabled} scale={2} />
                  <span className="room-text routine-text">
                    <span className="room-name routine-name" dir="auto">
                      {routine.name}
                    </span>
                    <span id={detailsId} className="routine-details">
                      <span className="routine-target-line">
                        <span className="sr-only">{t('routineTargetWord')} </span>
                        <bdi>{target}</bdi>
                      </span>
                      <span className="routine-when-line">
                        {mark && <span className="routine-last" data-tone={mark.tone} aria-hidden="true" />}
                        <span className="sr-only">{routine.enabled ? `${t('routineNextWord')} ` : ''}</span>
                        <span>{when}</span>
                        {mark && <span className="sr-only">{`. ${t(mark.key)}`}</span>}
                      </span>
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <p role="status" className="rail-bots-status">
        {actions.status}
      </p>
    </section>
  );
}
