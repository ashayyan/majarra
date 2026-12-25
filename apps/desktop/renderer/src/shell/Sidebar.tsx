import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { MAX_BOTS, type ThreadSummary } from '../bridge';
import { ownChats } from '../ThreadList';
import { ChatMenu } from '../chat/ChatMenu';
import type { ToolAct } from '../chat/tools';
import { APP_LANG, useT, type MessageKey } from '../i18n';
import { fillTemplate, helperWords, roomMembers, STATE_WORD, type BotView, type RoomView } from '../galaxy/model';
import { LineIcon } from '../icons/LineIcon';
import { useShortcuts } from '../keymap/overrides';
import { Planet } from '../planets/Planet';
import { Sun } from '../planets/Sun';
import { botPlanetState } from '../planets/state';
import { WorkMark } from '../states/WorkMark';
import { useHiddenBots } from './hiddenBots';
import type { LiveRun } from './liveRuns';
import { needWords, type NeedsYou } from './needsYou';
import { PlanLine } from './PlanLine';
import type { PlanUse } from './planUse';
import { shortWhen, sinceWords } from './shortWhen';
import { StopAll } from './StopAll';
import { FOLDS, MORE_PLACES, SIDE_PLACES, SIDE_SHORT, type SideActions } from './sidePlaces';
import { useFolded } from './useFolded';
import { useMinute } from './useMinute';
import { useWindowHeight } from './useWindowWidth';

/** Chats an opened bot or room shows; the rest are in Recent. */
const RECENT_MAX = 6;
const LIST = new Intl.ListFormat(APP_LANG, { type: 'conjunction', style: 'long' });

/** What can be done with a list of bots or rooms. Without it (no app bridge) the rows are plain. */
export interface SideListActions {
  onAdd: () => void;
  onEdit: (id: string) => void;
  onChat: (id: string) => void;
  /** Polite line after a create, an edit or a delete. */
  status?: string;
  /** Whose editor is open, or 'new'. */
  open?: string | null;
}

export interface SidebarProps {
  bots: readonly BotView[];
  rooms: readonly RoomView[];
  /** Every chat, newest first: a bot's last line and its recent chats come from here. */
  threads: readonly ThreadSummary[];
  runs: readonly LiveRun[];
  needs: readonly NeedsYou[];
  selectedId: string | null;
  onOpenThread?: ((threadId: string) => void) | undefined;
  /** Opens what waits for the person, at its question. */
  onOpenNeed?: ((need: NeedsYou) => void) | undefined;
  /** What else a chat's row can do, put after the row. */
  chatMenu?: ((thread: ThreadSummary) => ReactNode) | undefined;
  onSearch: () => void;
  searchOpen: boolean;
  onNewChat?: (() => void) | undefined;
  botActions?: SideListActions | undefined;
  roomActions?: SideListActions | undefined;
  places: SideActions;
  /** The main view on show, to mark its place; 'home' for a new chat with nothing in it. */
  current: string;
  plan: PlanUse | null;
  onOpenUsage?: (() => void) | undefined;
  /** column: in the shell. drawer: over it, opened from Menu (under 760 px, or beside an open work panel under 1100). */
  mode: 'column' | 'drawer';
  /** Something runs: the open drawer covers the title bar, so it carries Stop all itself. */
  onStopAll?: (() => void) | undefined;
  drawerOpen: boolean;
  onCloseDrawer: () => void;
  /** The list of recent chats. */
  children?: ReactNode;
}

const focusMenu = () => document.querySelector<HTMLElement>('[data-menu]')?.focus();

/**
 * The sidebar: what you start from, what needs you, your bots, rooms and recent chats as one list
 * that scrolls, then the places and the plan most in use. It is always in the page, so its list keeps
 * its place; as a drawer it only slides in over the app.
 */
export function Sidebar(props: SidebarProps) {
  const { bots, rooms, threads, runs, needs, mode, drawerOpen, onCloseDrawer, onOpenThread, chatMenu, children } = props;
  const t = useT();
  const root = useRef<HTMLDivElement>(null);
  const now = useMinute();
  const own = useMemo(() => ownChats(threads), [threads]);
  const shown = mode === 'column' || drawerOpen;
  const modal = mode === 'drawer' && drawerOpen;

  // The drawer takes the focus, and gives it back to Menu unless what it opened took it.
  const wasModal = useRef(false);
  useEffect(() => {
    if (modal) root.current?.querySelector<HTMLElement>('button:not(.btn-stop)')?.focus();
    else if (wasModal.current && (document.activeElement === document.body || root.current?.contains(document.activeElement))) focusMenu();
    wasModal.current = modal;
  }, [modal]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (!modal || e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    e.stopPropagation();
    onCloseDrawer();
  };

  // One row at a time is marked: a chat that needs the person is marked there, not in the lists under it too.
  const listed = needs.some((n) => n.threadId === props.selectedId) ? null : props.selectedId;
  // What a row opens shows in the app, so the drawer gets out of its way. Folds and menus only change the drawer.
  const onClick = (e: MouseEvent) => {
    const button = modal && e.target instanceof Element ? e.target.closest('button') : null;
    if (button && !button.matches('[data-keeps-drawer] *, [data-keeps-drawer], [aria-disabled="true"], [aria-haspopup="menu"]')) onCloseDrawer();
  };

  return (
    <>
      {modal && <div className="side-veil" onClick={onCloseDrawer} />}
      <div
        ref={root}
        className="side"
        data-mode={mode}
        data-open={shown}
        inert={!shown}
        onKeyDown={onKeyDown}
        onClick={onClick}
        // The keymap stands down for an open modal (only Stop all gets past), as it does for the palette.
        {...(modal ? { role: 'dialog', 'aria-modal': true, 'aria-label': t('railMenu') } : {})}
      >
        <nav className="side-in" aria-label={t('sideNav')}>
          <SideTop {...props} />
          <div className="side-scroll">
            {needs.length > 0 && <NeedsYouList needs={needs} bots={bots} threads={threads} actions={props.botActions} now={now} selectedId={props.selectedId} onOpenNeed={props.onOpenNeed} />}
            <BotList bots={bots} needs={needs} threads={own} runs={runs} actions={props.botActions} now={now} selectedId={listed} onOpenThread={onOpenThread} chatMenu={chatMenu} />
            {(rooms.length > 0 || props.roomActions) && (
              <RoomList rooms={rooms} bots={bots} threads={own} runs={runs} actions={props.roomActions} selectedId={listed} onOpenThread={onOpenThread} chatMenu={chatMenu} />
            )}
            {children}
          </div>
          <SideFoot {...props} now={now} />
        </nav>
      </div>
    </>
  );
}

/** The name, search (the palette) and New chat. */
function SideTop({ onSearch, searchOpen, onNewChat, current, mode, drawerOpen, onStopAll }: SidebarProps) {
  const t = useT();
  const keys = useShortcuts().now;
  return (
    <div className="side-top">
      <div className="side-brand">
        <Sun size={20} />
        <h1 className="wordmark">{t('wordmark')}</h1>
        {mode === 'drawer' && drawerOpen && onStopAll && <StopAll icon onStopAll={onStopAll} />}
        <button
          type="button"
          className="btn btn-icon"
          aria-label={t('railSearch')}
          title={`${t('railSearch')} (${keys.palette.keys.join('+')})`}
          aria-haspopup="dialog"
          aria-expanded={searchOpen}
          aria-keyshortcuts={keys.palette.aria}
          onClick={onSearch}
        >
          <LineIcon name="search" />
        </button>
      </div>
      {onNewChat && (
        <button type="button" className="row" aria-current={current === 'home' ? 'page' : undefined} aria-keyshortcuts={keys.newChat.aria} data-new-chat="" onClick={onNewChat}>
          <LineIcon name="plus" />
          {t('chatNew')}
          {/* Said once, by aria-keyshortcuts, so the key cap stays out of the name. */}
          <kbd className="row-end" aria-hidden="true">
            {keys.newChat.keys.join(' ')}
          </kbd>
        </button>
      )}
    </div>
  );
}

/** The places, More and the plan most in use: always in sight under the list. */
function SideFoot({ places, current, plan, onOpenUsage, now }: SidebarProps & { now: number }) {
  const t = useT();
  const short = useWindowHeight() < SIDE_SHORT;
  const inMore = (id: string) => short && FOLDS.includes(id);
  const more = [...SIDE_PLACES.flatMap((p) => (p.id !== 'more' && inMore(p.id) ? [p] : [])), ...MORE_PLACES].filter((p) => places[p.id]);
  return (
    <div className="side-foot">
      {SIDE_PLACES.map((place) => {
        if (place.id === 'more') {
          if (more.length === 0) return null;
          return (
            <ChatMenu
              key={place.id}
              className="row side-more"
              placement="above"
              current={more.some((p) => p.id === current)}
              label={
                <>
                  <LineIcon name={place.icon} />
                  {t(place.name)}
                </>
              }
              items={more.map((p) => ({
                id: p.id,
                label: t(p.name),
                icon: <LineIcon name={p.icon} />,
                current: current === p.id,
                run: () => places[p.id]?.(),
              }))}
            />
          );
        }
        const open = inMore(place.id) ? undefined : places[place.id];
        return (
          open && (
            <button key={place.id} type="button" className="row" aria-current={current === place.id ? 'page' : undefined} onClick={open}>
              <LineIcon name={place.icon} />
              {t(place.name)}
            </button>
          )
        );
      })}
      {onOpenUsage && <PlanLine use={plan} now={now} onOpen={onOpenUsage} current={current === 'usage'} />}
    </div>
  );
}

/** A section's heading, which folds it; how many there are and what adds one stand at its end. */
function SectionHead({ id, name, folded, onFold, children }: { id: string; name: string; folded: boolean; onFold: () => void; children?: ReactNode }) {
  return (
    <div className="side-head">
      <h2 id={id} className="side-heading">
        <button type="button" className="side-fold" data-keeps-drawer="" aria-expanded={!folded} onClick={onFold}>
          {name}
          <LineIcon name="chevron" size={14} className="side-fold-mark" />
        </button>
      </h2>
      {children}
    </div>
  );
}

/**
 * What cannot go on without the person, and for how long: each row opens its chat at the question.
 * Only here while there is something. A bot that waits is here instead of in the list of bots, so its
 * own buttons come with it.
 */
function NeedsYouList({
  needs,
  bots,
  threads,
  actions,
  now,
  selectedId,
  onOpenNeed,
}: Pick<SidebarProps, 'needs' | 'bots' | 'threads' | 'selectedId' | 'onOpenNeed'> & { actions: SideListActions | undefined; now: number }) {
  const t = useT();
  const id = useId();
  return (
    <section className="side-section">
      <div className="side-head">
        <h2 id={id} className="side-heading">
          {t('sideNeedsYou')}
        </h2>
      </div>
      <ul className="rows" aria-labelledby={id}>
        {needs.map((need, i) => {
          const { bot, chat, line } = needWords(need, bots, threads, t);
          return (
            <li key={need.threadId} className="side-row">
              <button
                type="button"
                className="row side-bot"
                aria-current={need.threadId === selectedId ? 'true' : undefined}
                title={[chat, bot?.name, line].filter(Boolean).join(': ')}
                onClick={() => onOpenNeed?.(need)}
              >
                <span className="side-mark" aria-hidden="true">
                  {bot ? <Planet color={bot.color} id={bot.id} state="waiting" label={t('botStateWaiting')} moons={bot.helpers ?? 0} /> : <WorkMark state="waiting" />}
                </span>
                <span className="row-text">
                  <span className="side-name">
                    <span className="side-cut" dir="auto">
                      {chat}
                    </span>
                    <span className="row-end">{sinceWords(need.since, now, t)}</span>
                  </span>
                  <span dir="auto">
                    {bot && (
                      <>
                        <bdi>{bot.name}</bdi>:{' '}
                      </>
                    )}
                    <bdi data-needs-you="">{line}</bdi>
                  </span>
                </span>
              </button>
              {/* Once per bot, whatever it waits for. */}
              {bot && actions && needs.findIndex((n) => n.botId === bot.id) === i && (
                <BotButtons bot={bot} word={t('botStateWaiting')} actions={actions} />
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The chats a bot or a room had last, under its row. */
function RecentChats({ id, name, chats, selectedId, onOpenThread, chatMenu }: { id: string; name: string; chats: readonly ThreadSummary[] } & Pick<SidebarProps, 'selectedId' | 'onOpenThread' | 'chatMenu'>) {
  const t = useT();
  if (chats.length === 0) {
    return (
      <p id={id} className="side-note side-chats">
        {t('sideNoChats')}
      </p>
    );
  }
  return (
    <ul id={id} className="rows side-chats" aria-label={name}>
      {chats.slice(0, RECENT_MAX).map((chat) => (
        <li key={chat.id} className={chatMenu && 'side-row'}>
          <button type="button" className="row" title={chat.title} aria-current={chat.id === selectedId ? 'true' : undefined} data-thread={chat.id} onClick={() => onOpenThread?.(chat.id)}>
            <span className="side-cut" dir="auto">
              {chat.title}
            </span>
          </button>
          {chatMenu && <span className="side-acts">{chatMenu(chat)}</span>}
        </li>
      ))}
    </ul>
  );
}

const ACT_WORDS: Readonly<Record<ToolAct, MessageKey>> = {
  reading: 'sideReading',
  running: 'sideRunning',
  searching: 'sideSearching',
  editing: 'sideEditing',
};

/** What a bot is doing in a few words, or null while it does nothing. */
function doingLine(run: LiveRun | undefined, t: (key: MessageKey) => string): string | null {
  if (!run) return null;
  if (run.doing === 'waiting') return t('botStateWaiting');
  if (run.doing === 'tool') return run.act ? fillTemplate(t(ACT_WORDS[run.act]), { what: run.line ?? '' }) : run.line;
  return t(run.doing === 'writing' ? 'sideWriting' : 'sideThinking');
}

interface ListProps extends Pick<SidebarProps, 'threads' | 'runs' | 'selectedId' | 'onOpenThread' | 'chatMenu'> {
  actions: SideListActions | undefined;
}

function BotList({ bots, needs, threads, runs, actions, now, selectedId, onOpenThread, chatMenu }: ListProps & { bots: readonly BotView[]; needs: readonly NeedsYou[]; now: number }) {
  const t = useT();
  const headingId = useId();
  const fullId = useId();
  const [folded, toggleFold] = useFolded('bots');
  const full = bots.length >= MAX_BOTS;
  const count = { count: String(bots.length), max: String(MAX_BOTS) };
  // Bots the person tucked away (only in the app, not a fixture sky).
  const { hidden } = useHiddenBots();
  // One that waits is at the top, under Needs you.
  const shown = bots.filter((bot) => !(actions && hidden.has(bot.id)) && !needs.some((n) => n.botId === bot.id));
  const tucked = actions ? bots.filter((bot) => hidden.has(bot.id)) : [];
  return (
    <section className="side-section" aria-labelledby={headingId}>
      <SectionHead id={headingId} name={t('botsNav')} folded={folded} onFold={toggleFold}>
        {actions && (
          <>
            <span className="side-count" role="img" aria-label={fillTemplate(t('botsCountLabel'), count)}>
              {fillTemplate(t('botsCount'), count)}
            </span>
            {bots.length > 0 && (
              // At the limit the button stays reachable and says why it does nothing.
              <button
                type="button"
                className="btn btn-icon side-add"
                data-bot-add=""
                aria-label={t('botNew')}
                aria-disabled={full || undefined}
                aria-describedby={full ? fullId : undefined}
                aria-haspopup="dialog"
                aria-expanded={actions.open === 'new'}
                title={full ? t('botsFull') : t('botNew')}
                onClick={full ? undefined : actions.onAdd}
              >
                <LineIcon name="plus" size={16} />
              </button>
            )}
          </>
        )}
      </SectionHead>
      {actions && full && (
        // Said to a screen reader by the button; shown once the person is at it.
        <p id={fullId} className="side-note side-full">
          {t('botsFull')}
        </p>
      )}
      {!folded && bots.length === 0 && (
        <div className="side-empty">
          <p className="side-note">{actions ? t('noBotsHint') : t('galaxyNoBots')}</p>
          {actions && (
            <button type="button" className="btn btn-primary btn-small" data-bot-add="" aria-haspopup="dialog" aria-expanded={actions.open === 'new'} onClick={actions.onAdd}>
              {t('addFirstBot')}
            </button>
          )}
        </div>
      )}
      {!folded && shown.length > 0 && (
        <ul className="rows" aria-labelledby={headingId}>
          {shown.map((bot) => (
            <BotRow
              key={bot.id}
              bot={bot}
              chats={threads.filter((x) => x.botId === bot.id && !x.roomId)}
              run={runs.find((r) => r.botId === bot.id && r.doing === 'waiting') ?? runs.findLast((r) => r.botId === bot.id)}
              actions={actions}
              now={now}
              selectedId={selectedId}
              onOpenThread={onOpenThread}
              chatMenu={chatMenu}
            />
          ))}
        </ul>
      )}
      {!folded && tucked.length > 0 && <HiddenBots bots={tucked} />}
      {actions && (
        <p role="status" className="side-note">
          {actions.status}
        </p>
      )}
    </section>
  );
}

interface BotRowProps extends Pick<SidebarProps, 'selectedId' | 'onOpenThread' | 'chatMenu'> {
  bot: BotView;
  chats: readonly ThreadSummary[];
  run: LiveRun | undefined;
  actions: SideListActions | undefined;
  now: number;
}

/** A bot: its planet, its name, and what it does now or did last. Opens to its recent chats. */
function BotRow({ bot, chats, run, actions, now, selectedId, onOpenThread, chatMenu }: BotRowProps) {
  const t = useT();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const word = t(STATE_WORD[bot.state]);
  const helpers = helperWords(bot, t);
  const last = chats[0];
  const line = doingLine(run, t) ?? (bot.state === 'idle' ? (last?.title ?? t('sideNoChats')) : word);
  const when = run ? sinceWords(run.since, now, t) : last ? shortWhen(last.updatedAt, now) : '';
  const body = (
    <>
      {/* The row says the name and state in words; the planet repeats it in pictures. */}
      <span className="side-mark" aria-hidden="true">
        <Planet color={bot.color} id={bot.id} state={botPlanetState(bot.state)} label={word} moons={bot.helpers ?? 0} />
      </span>
      <span className="row-text">
        <span className="side-name">
          <span className="side-cut bot-name" dir="auto">
            {bot.name}
          </span>
          {actions && <LineIcon name="chevron" size={14} className="side-open-mark" />}
          {when !== '' && <span className="row-end">{when}</span>}
        </span>
        {/* What it does says its state; what it did last does not. */}
        {line !== word && <span className="sr-only">{word}</span>}
        {helpers && <span className="sr-only">{helpers}</span>}
        <span className="side-line" dir="auto">
          {line}
        </span>
      </span>
    </>
  );
  if (!actions) {
    return (
      <li className="side-item" data-state={bot.state} title={fillTemplate(t('botTitle'), { name: bot.name, state: word })}>
        <div className="row side-bot">{body}</div>
      </li>
    );
  }
  return (
    <li className="side-item" data-state={bot.state}>
      <div className="side-row">
        <button
          type="button"
          className="row side-bot"
          data-keeps-drawer=""
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          title={`${bot.name}: ${line}`}
          onClick={() => setOpen((was) => !was)}
        >
          {body}
        </button>
        <BotButtons bot={bot} word={word} actions={actions} />
      </div>
      {open && <RecentChats id={listId} name={fillTemplate(t('sideChatsOf'), { name: bot.name })} chats={chats} selectedId={selectedId} onOpenThread={onOpenThread} chatMenu={chatMenu} />}
    </li>
  );
}

function BotButtons({ bot, word, actions }: { bot: BotView; word: string; actions: SideListActions }) {
  const t = useT();
  return (
    <RowActions
      chatName={fillTemplate(t('botChatWith'), { name: bot.name })}
      editName={fillTemplate(t('botRowLabel'), { name: bot.name, state: word })}
      onChat={() => actions.onChat(bot.id)}
      onEdit={() => actions.onEdit(bot.id)}
      editing={actions.open === bot.id}
    />
  );
}

/** New chat and Edit at the end of a row: they show under the pointer and with the keyboard's focus. */
function RowActions({ chatName, editName, onChat, onEdit, editing }: { chatName: string; editName: string; onChat?: (() => void) | undefined; onEdit: () => void; editing: boolean }) {
  return (
    <span className="side-acts">
      {onChat && (
        <button type="button" className="btn btn-icon" aria-label={chatName} title={chatName} onClick={onChat}>
          <LineIcon name="chat" size={16} />
        </button>
      )}
      <button type="button" className="btn btn-icon" aria-label={editName} title={editName} aria-haspopup="dialog" aria-expanded={editing} onClick={onEdit}>
        <LineIcon name="edit" size={16} />
      </button>
    </span>
  );
}

/** The bots hidden from the sidebar, under one button; each comes back with Show. */
function HiddenBots({ bots }: { bots: readonly BotView[] }) {
  const t = useT();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const { show } = useHiddenBots();
  return (
    <div className="side-hidden">
      <button type="button" className="row" data-keeps-drawer="" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((was) => !was)}>
        {fillTemplate(t('botsHiddenToggle'), { count: String(bots.length) })}
      </button>
      <div id={listId} hidden={!open}>
        {open && (
          <>
            <p className="side-note">{t('botsHiddenHint')}</p>
            <ul className="rows">
              {bots.map((bot) => (
                <li key={bot.id} className="row side-hidden-row">
                  <span className="side-mark" aria-hidden="true">
                    <Planet color={bot.color} id={bot.id} />
                  </span>
                  <span className="side-cut" dir="auto">
                    {bot.name}
                  </span>
                  <button
                    type="button"
                    className="btn btn-small"
                    data-keeps-drawer=""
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

function RoomList({ rooms, bots, threads, runs, actions, selectedId, onOpenThread, chatMenu }: ListProps & { rooms: readonly RoomView[]; bots: readonly BotView[] }) {
  const t = useT();
  const headingId = useId();
  const [folded, toggleFold] = useFolded('rooms');
  return (
    <section className="side-section" aria-labelledby={headingId}>
      <SectionHead id={headingId} name={t('roomsNav')} folded={folded} onFold={toggleFold}>
        {actions && (
          <button
            type="button"
            className="btn btn-icon side-add"
            data-room-add=""
            aria-label={t('roomNew')}
            aria-haspopup="dialog"
            aria-expanded={actions.open === 'new'}
            title={t('roomNew')}
            onClick={actions.onAdd}
          >
            <LineIcon name="plus" size={16} />
          </button>
        )}
      </SectionHead>
      {!folded && rooms.length === 0 && <p className="side-note">{t('roomsEmpty')}</p>}
      {!folded && rooms.length > 0 && (
        <ul className="rows" aria-labelledby={headingId}>
          {rooms.map((room) => (
            <RoomRow
              key={room.id}
              room={room}
              members={roomMembers(room, bots)}
              chats={threads.filter((x) => x.roomId === room.id)}
              runs={runs}
              actions={actions}
              selectedId={selectedId}
              onOpenThread={onOpenThread}
              chatMenu={chatMenu}
            />
          ))}
        </ul>
      )}
      {actions && (
        <p role="status" className="side-note">
          {actions.status}
        </p>
      )}
    </section>
  );
}

interface RoomRowProps extends Pick<SidebarProps, 'runs' | 'selectedId' | 'onOpenThread' | 'chatMenu'> {
  room: RoomView;
  members: readonly BotView[];
  chats: readonly ThreadSummary[];
  actions: SideListActions | undefined;
}

/** A room: its name, and once opened who is in it and its recent chats. */
function RoomRow({ room, members, chats, runs, actions, selectedId, onOpenThread, chatMenu }: RoomRowProps) {
  const t = useT();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const names = LIST.format(members.map((b) => b.name));
  const busy = runs.filter((r) => chats.some((c) => c.id === r.threadId));
  const body = (
    <>
      <LineIcon name="room" className="room-mark" />
      <span className="side-cut" dir="auto">
        {room.name}
      </span>
      {busy.length > 0 && <WorkMark state={busy.some((r) => r.doing === 'waiting') ? 'waiting' : 'working'} className="row-end" />}
    </>
  );
  if (!actions) {
    return (
      <li className="side-item" title={room.name}>
        <div className="row">{body}</div>
        <p className="sr-only">{names}</p>
      </li>
    );
  }
  return (
    <li className="side-item">
      <div className="side-row">
        <button
          type="button"
          className="row"
          data-keeps-drawer=""
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          title={names === '' ? room.name : `${room.name}: ${names}`}
          onClick={() => setOpen((was) => !was)}
        >
          {body}
          <span className="sr-only">{names}</span>
        </button>
        <RowActions
          chatName={fillTemplate(t('roomChatIn'), { name: room.name })}
          editName={fillTemplate(t('roomRowLabel'), { name: room.name })}
          // A room with nobody in it has nobody to answer.
          onChat={members.length > 0 ? () => actions.onChat(room.id) : undefined}
          onEdit={() => actions.onEdit(room.id)}
          editing={actions.open === room.id}
        />
      </div>
      {open && (
        <>
          {names !== '' && (
            <p className="side-note side-chats" dir="auto">
              {names}
            </p>
          )}
          <RecentChats id={listId} name={fillTemplate(t('sideChatsIn'), { name: room.name })} chats={chats} selectedId={selectedId} onOpenThread={onOpenThread} chatMenu={chatMenu} />
        </>
      )}
    </li>
  );
}
