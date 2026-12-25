import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { APP_LANG, useT, type MessageKey } from '../i18n';
import type { ThreadSummary } from '../bridge';
import { LineIcon } from '../icons/LineIcon';
import { Planet } from '../planets/Planet';
import { botPlanetState } from '../planets/state';
import { Sun } from '../planets/Sun';
import type { PlanetSkin } from '../planets/looks';
import { REWARD_NAME } from '../trophies/model';
import { Badge, type BadgeId } from '../trophies/RewardArt';
import { useReducedMotion } from '../motion/reducedMotion';
import type { LiveRun } from '../shell/liveRuns';
import { sinceWords } from '../shell/shortWhen';
import { useMinute } from '../shell/useMinute';
import { useWindowHeight } from '../shell/useWindowWidth';
import type { EquippedView } from '../bridge';
import { MenuList, type MenuEntry } from './MenuList';
import { fillTemplate, formatUsd, helperWords, STATE_WORD, type BotState, type BotView, type RoomView, type Wait } from './model';
import type { Handoff } from './live';
import { SkyMenu } from './SkyMenu';
import {
  bodyAt,
  COMET_STEP_MS,
  COMET_STEPS,
  cometAt,
  linkLine,
  nameLines,
  nextStepIn,
  ORBIT_LEAN,
  PLANET_RISE,
  skyGeometry,
  skyHeight,
  skyStars,
  sunFrom,
  WORDS_HEIGHT,
  wordsShift,
  type Point,
} from './layout';

const LIST = new Intl.ListFormat(APP_LANG, { type: 'conjunction', style: 'long' });

/** Until the sky is measured (and in jsdom, which has no layout): beside the sidebar in a 1280 px window. */
const FALLBACK_WIDTH = 1004;
/** The stars thin out over this many pixels where the sky runs into the page. */
const FADE = 56;
const HOLD_KEY = 'majarra.galaxy.hold';
/** Half a planet's menu and some air, to keep it inside the sky's sides. */
const MENU_HALF = 144;

export interface GalaxyHomeProps {
  bots: readonly BotView[];
  rooms: readonly RoomView[];
  /** Every chat, newest first: a bot's latest chat to continue. */
  threads: readonly ThreadSummary[];
  /** Comets in flight (room hand-offs). */
  handoffs: readonly Handoff[];
  /** Runs in progress: how long a bot has been working. */
  runs?: readonly LiveRun[];
  /** What each bot's runs cost on the person's own key today, in USD. */
  spend?: ReadonlyMap<string, number>;
  onOpenMemory?: (() => void) | undefined;
  memoryOpen?: boolean;
  /** A press on a planet: its chat, wherever it is most needed. */
  onOpenBot: (botId: string) => void;
  onOpenThread: (thread: ThreadSummary) => void;
  onChatBot: (botId: string) => void;
  onEditBot: (botId: string) => void;
  onChatRoom: (roomId: string) => void;
  onAddBot?: (() => void) | undefined;
  reducedMotion?: boolean;
  /** Season rewards worn (2026-12-17): the galaxy's theme, and a skin or a badge per bot. */
  look?: EquippedView;
}

/** The sky in a line, for a screen reader: who is waiting for you, who is working, who stopped. */
export function skySaying(bots: readonly BotView[], t: (key: MessageKey) => string): string {
  if (bots.length === 0) return t('galaxySayNoBots');
  const names = (state: BotState) => bots.filter((b) => b.state === state).map((b) => b.name);
  const waits = (wait: Wait) => bots.filter((b) => b.state === 'waiting' && (b.wait ?? 'approval') === wait).map((b) => b.name);
  const line = (list: string[], one: MessageKey, many: MessageKey) =>
    list.length === 0
      ? []
      : [
          list.length === 1
            ? fillTemplate(t(one), { name: list[0] ?? '' })
            : fillTemplate(t(many), { names: LIST.format(list) }),
        ];
  const parts = [
    ...line(waits('approval'), 'galaxySayWaitingOne', 'galaxySayWaitingMany'),
    ...line(waits('question'), 'galaxySayQuestionOne', 'galaxySayQuestionMany'),
    ...line(waits('signIn'), 'galaxySaySignInOne', 'galaxySaySignInMany'),
    ...line(waits('plan'), 'galaxySayPlanOne', 'galaxySayPlanMany'),
    ...line(names('thinking'), 'galaxySayWorkingOne', 'galaxySayWorkingMany'),
    ...line(names('limit'), 'galaxySayLimitOne', 'galaxySayLimitMany'),
    ...line(names('error'), 'galaxySayErrorOne', 'galaxySayErrorMany'),
  ];
  return parts.length > 0 ? parts.join(' ') : t('galaxySayQuiet');
}

type Item = { kind: 'sun' } | { kind: 'bot'; bot: BotView } | { kind: 'add' };

/**
 * The sky on Home (P2-F1): you as the Sun, your bots as planets on tilted orbits, lit by that Sun,
 * and a comet when a room hands the turn from one member to the next. How a planet turns says what
 * its bot does, and the words under it say it too; layout.ts keeps those words clear of everything.
 *
 * Motion costs nothing between steps: a single timeout wakes for the next orbit step (or comet
 * step) and nothing else runs. The orbits hold still while the pointer or focus is in the sky,
 * while the window is hidden, when the person keeps the planets still, and always under reduced
 * motion (then the comet is a still mark halfway along).
 *
 * For screen readers it is a list of buttons, the Sun first, then each bot ("Researcher, Working");
 * arrow keys move between them. A press opens the bot's chat; a right click, the menu key or Alt+Down
 * shows what else it can do.
 */
export function GalaxyHome({
  bots,
  rooms,
  threads,
  handoffs,
  runs,
  spend,
  onOpenMemory,
  memoryOpen = false,
  onOpenBot,
  onOpenThread,
  onChatBot,
  onEditBot,
  onChatRoom,
  onAddBot,
  reducedMotion,
  look,
}: GalaxyHomeProps) {
  const t = useT();
  const still = useReducedMotion(reducedMotion);
  const listId = useId();
  const now = useMinute();
  const skyRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(FALLBACK_WIDTH);
  const windowHeight = useWindowHeight();
  const count = bots.length;
  const names = bots.map((b) => b.name).join('\n');
  const g = useMemo(() => {
    const one = skyGeometry(width, skyHeight(width, windowHeight, count), count);
    return nameLines(names.split('\n'), one.words) === 1 ? one : skyGeometry(width, skyHeight(width, windowHeight, count, 2), count, 2);
  }, [width, windowHeight, count, names]);
  const stars = useMemo(() => skyStars(g, FADE), [g]);

  useLayoutEffect(() => {
    const el = skyRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const read = () => {
      const wide = Math.round(el.getBoundingClientRect().width);
      if (wide > 0) setWidth(wide);
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // --- Holding still ---------------------------------------------------------------------------
  const [pointerIn, setPointerIn] = useState(false);
  const [focusIn, setFocusIn] = useState(false);
  const [hidden, setHidden] = useState(() => typeof document !== 'undefined' && document.hidden);
  const [hold, setHold] = useState(() => {
    try {
      return localStorage.getItem(HOLD_KEY) === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    const onVis = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);
  const keepStill = (on: boolean) => {
    setHold(on);
    try {
      localStorage.setItem(HOLD_KEY, on ? '1' : '0');
    } catch {
      // A full or blocked store only loses the choice for next time.
    }
  };
  const turning = !still && !hold && !pointerIn && !focusIn && !hidden;

  // --- The clock: elapsed turning time, and the wall time comets are measured against ----------
  const [clock, setClock] = useState(() => ({ elapsed: 0, now: Date.now() }));
  const since = useRef<number | null>(null);
  const banked = useRef(0);
  useEffect(() => {
    if (turning) {
      since.current = performance.now();
      return () => {
        if (since.current !== null) banked.current += performance.now() - since.current;
        since.current = null;
      };
    }
    return undefined;
  }, [turning]);

  const flying = !still && !hidden && handoffs.length > 0;
  useEffect(() => {
    if (!turning && !flying) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const elapsedNow = () => banked.current + (since.current === null ? 0 : performance.now() - since.current);
    const schedule = () => {
      let wait = turning ? nextStepIn(elapsedNow()) : Infinity;
      if (flying) {
        const at = Date.now();
        for (const h of handoffs) {
          const age = at - h.at;
          if (age < COMET_STEPS * COMET_STEP_MS) wait = Math.min(wait, COMET_STEP_MS - (age % COMET_STEP_MS));
        }
      }
      if (!Number.isFinite(wait)) return;
      timer = setTimeout(() => {
        setClock({ elapsed: elapsedNow(), now: Date.now() });
        schedule();
      }, Math.max(16, Math.ceil(wait) + 1));
    };
    schedule();
    return () => clearTimeout(timer);
  }, [turning, flying, handoffs]);

  // --- Where everything is ---------------------------------------------------------------------
  const pos = useMemo(() => {
    const map = new Map<string, Point>();
    bots.forEach((b, i) => {
      const slot = g.slots[i];
      if (slot) map.set(b.id, bodyAt(g, slot, still ? 0 : clock.elapsed));
    });
    return map;
  }, [bots, g, clock.elapsed, still]);

  // A room's line shows only while it says something: the room is pointed at, or hands a turn over.
  const [litRoom, setLitRoom] = useState<string | null>(null);
  const clear = g.planet * 0.42;
  const links = rooms.flatMap((room) => {
    const handing = handoffs.some((h) => room.botIds.includes(h.from) && room.botIds.includes(h.to));
    if (room.id !== litRoom && !handing) return [];
    const pts = room.botIds.flatMap((id) => pos.get(id) ?? []);
    const d = pts.map((p, i) => (i === 0 ? '' : linkLine(pts[i - 1] ?? p, p, clear))).join('');
    return [{ id: room.id, d }];
  });

  // --- Keyboard: one tab stop, arrows in reading order ------------------------------------------
  const items: Item[] = [
    { kind: 'sun' },
    ...bots.map((bot): Item => ({ kind: 'bot', bot })),
    ...(bots.length === 0 && onAddBot ? [{ kind: 'add' } as Item] : []),
  ];
  const keyOf = (item: Item) => (item.kind === 'bot' ? `bot:${item.bot.id}` : item.kind);
  const [activeKey, setActiveKey] = useState('sun');
  const active = items.some((i) => keyOf(i) === activeKey) ? activeKey : 'sun';
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const focusItem = (key: string) => {
    setActiveKey(key);
    refs.current.get(key)?.focus();
  };
  const onListKey = (e: ReactKeyboardEvent) => {
    const next = ['ArrowDown', 'ArrowRight'];
    const prev = ['ArrowUp', 'ArrowLeft'];
    const at = items.findIndex((i) => keyOf(i) === active);
    let to = -1;
    if (next.includes(e.key)) to = (at + 1) % items.length;
    else if (prev.includes(e.key)) to = (at - 1 + items.length) % items.length;
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = items.length - 1;
    const item = items[to];
    if (!item) return;
    e.preventDefault();
    focusItem(keyOf(item));
  };

  // --- A planet's small menu -------------------------------------------------------------------
  const [menu, setMenu] = useState<string | null>(null);
  const menuBot = bots.find((b) => b.id === menu) ?? null;
  const menuAt = menuBot && pos.get(menuBot.id);
  const menuItems = (bot: BotView): MenuEntry[] => {
    // Its own chats only: not a room's, nor a part it handed to a helper.
    const last = threads.find((th) => th.botId === bot.id && !th.roomId && !th.parentThreadId);
    return [
      ...(last ? [{ id: 'last', icon: 'resume' as const, label: t('galaxyContinue'), run: () => onOpenThread(last) }] : []),
      { id: 'new', icon: 'chat', label: fillTemplate(t('botChatWith'), { name: bot.name }), run: () => onChatBot(bot.id) },
      { id: 'edit', icon: 'edit', label: fillTemplate(t('galaxyEdit'), { name: bot.name }), run: () => onEditBot(bot.id) },
    ];
  };

  // --- Drawing ---------------------------------------------------------------------------------
  const at = (p: Point, z?: number): CSSProperties =>
    ({ '--x': `${p.x}px`, '--y': `${p.y}px`, ...(z === undefined ? {} : { zIndex: z }) }) as CSSProperties;
  /** Its state, and how long it has been at work once that is a minute or more. */
  const stateWords = (b: BotView) => {
    const since = b.state === 'thinking' ? runs?.find((r) => r.botId === b.id)?.since : undefined;
    return since === undefined || now - since < 60_000 ? t(STATE_WORD[b.state]) : fillTemplate(t('galaxyWorkingFor'), { time: sinceWords(since, now, t) });
  };
  const named = (b: BotView) => {
    const name = fillTemplate(t('galaxyPlanetName'), { name: b.name, state: stateWords(b) });
    return [name, helperWords(b, t), badgeWords(b)].filter(Boolean).join(', ');
  };
  /** The mark a bot wears beside its planet, in words. */
  const badgeWords = (b: BotView) => {
    const badge = look?.badges[b.id];
    return badge ? fillTemplate(t('galaxyBadge'), { badge: t(REWARD_NAME[badge as BadgeId]) }) : null;
  };
  const saying = skySaying(bots, t);

  const comets = handoffs.flatMap((h) => {
    const a = pos.get(h.from);
    const b = pos.get(h.to);
    if (!a || !b) return [];
    const step = still ? COMET_STEPS / 2 : Math.floor((clock.now - h.at) / COMET_STEP_MS);
    if (step >= COMET_STEPS) return [];
    return [{ id: h.id, p: cometAt(a, b, step), toward: b.x >= a.x ? 1 : -1 }];
  });

  return (
    <div className="galaxy" data-turning={turning || undefined} data-still={still || undefined} data-look={look?.theme ?? undefined}>
      <SkyMenu
        bots={bots}
        rooms={rooms}
        onAddBot={onAddBot}
        onChatRoom={onChatRoom}
        onPointRoom={setLitRoom}
        hold={still || count === 0 ? undefined : { on: hold, onChange: keepStill }}
      />
      <p className="sr-only" aria-live="polite">
        {saying}
      </p>
      <div
        ref={skyRef}
        className="galaxy-sky"
        data-lines={g.lines === 2 ? 2 : undefined}
        style={{ blockSize: g.height, '--words': `${g.words}px` } as CSSProperties}
        onPointerEnter={() => setPointerIn(true)}
        onPointerLeave={() => setPointerIn(false)}
        onFocus={() => setFocusIn(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocusIn(false);
        }}
      >
        <svg className="galaxy-art" width={g.width} height={g.height} viewBox={`0 0 ${g.width} ${g.height}`} aria-hidden="true" focusable="false">
          <path className="galaxy-haze" d={stars.haze} />
          <path className="galaxy-dust" d={stars.dust} />
          <path className="galaxy-star" d={stars.bright} />
          <g transform={`rotate(${(ORBIT_LEAN * 180) / Math.PI} ${g.cx} ${g.cy})`}>
            {g.rings.map((ring, i) => (
              <ellipse key={i} className="galaxy-orbit" cx={g.cx} cy={g.cy} rx={ring.rx} ry={ring.ry} />
            ))}
          </g>
          {links.map((l) => (
            <path key={l.id} className="galaxy-link" data-room={l.id} d={l.d} />
          ))}
        </svg>

        <ul id={listId} className="galaxy-list" aria-label={t('galaxySkyLabel')} onKeyDown={onListKey}>
          <li className="galaxy-at galaxy-sun" style={at({ x: g.cx, y: g.cy })}>
            <button
              type="button"
              ref={(el) => {
                if (el) refs.current.set('sun', el);
                else refs.current.delete('sun');
              }}
              className="galaxy-sun-button"
              tabIndex={active === 'sun' ? 0 : -1}
              aria-label={onOpenMemory ? t('memoryOpenYou') : t('galaxyYou')}
              aria-haspopup={onOpenMemory ? 'dialog' : undefined}
              aria-expanded={onOpenMemory ? memoryOpen : undefined}
              aria-disabled={onOpenMemory ? undefined : true}
              onFocus={() => setActiveKey('sun')}
              onClick={onOpenMemory}
            >
              <Sun size={g.sun} glow />
              <span className="galaxy-sun-name">{t('galaxyYou')}</span>
            </button>
          </li>

          {bots.map((bot, i) => {
            const p = pos.get(bot.id);
            const size = g.slots[i]?.size;
            if (!p || !size) return null;
            const key = `bot:${bot.id}`;
            return (
              <li
                key={bot.id}
                className="galaxy-at galaxy-planet"
                data-state={bot.state}
                data-far={p.y < g.cy || undefined}
                style={{ ...at(p), '--planet': `${size}px`, '--dx': `${Math.round(wordsShift(g, p.x))}px` } as CSSProperties}
              >
                <button
                  type="button"
                  ref={(el) => {
                    if (el) refs.current.set(key, el);
                    else refs.current.delete(key);
                  }}
                  className="galaxy-planet-button"
                  tabIndex={active === key ? 0 : -1}
                  aria-label={named(bot)}
                  aria-keyshortcuts="Alt+ArrowDown"
                  title={[bot.name, badgeWords(bot)].filter(Boolean).join(', ')}
                  data-bot={bot.id}
                  onFocus={() => setActiveKey(key)}
                  onClick={() => onOpenBot(bot.id)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setMenu(bot.id);
                  }}
                  onKeyDown={(e) => {
                    if (e.key !== 'ArrowDown' || !e.altKey) return;
                    e.preventDefault();
                    e.stopPropagation();
                    setMenu(bot.id);
                  }}
                >
                  <Planet
                    color={bot.color}
                    id={bot.id}
                    state={botPlanetState(bot.state)}
                    label={t(STATE_WORD[bot.state])}
                    size={size}
                    moons={bot.helpers ?? 0}
                    sun={sunFrom(g, p)}
                    reducedMotion={still}
                    className="galaxy-planet-art"
                    skin={look?.skins[bot.id] as PlanetSkin | undefined}
                  />
                  {look?.badges[bot.id] && <Badge id={look.badges[bot.id] as BadgeId} size={16} className="galaxy-badge" />}
                  <span className="galaxy-words">
                    <span className="galaxy-planet-name">
                      <bdi>{bot.name}</bdi>
                    </span>{' '}
                    <span className="galaxy-planet-state">{stateWords(bot)}</span>
                  </span>
                </button>
              </li>
            );
          })}

          {bots.length === 0 && onAddBot && (
            <li className="galaxy-at galaxy-add" style={at({ x: g.cx, y: g.cy + (g.rings[0]?.ry ?? 0) })}>
              <button
                type="button"
                ref={(el) => {
                  if (el) refs.current.set('add', el);
                  else refs.current.delete('add');
                }}
                className="btn btn-small"
                data-bot-add=""
                tabIndex={active === 'add' ? 0 : -1}
                aria-haspopup="dialog"
                onFocus={() => setActiveKey('add')}
                onClick={onAddBot}
              >
                <LineIcon name="plus" />
                <span>{t('addFirstBot')}</span>
              </button>
            </li>
          )}
        </ul>

        <div className="galaxy-comets" aria-hidden="true">
          {comets.map((c) => (
            <span
              key={c.id}
              className="galaxy-at galaxy-comet"
              data-still={still || undefined}
              style={{ ...at(c.p), '--toward': c.toward } as CSSProperties}
            >
              <svg className="galaxy-comet-art" width={52} height={12} viewBox="0 0 52 12" focusable="false">
                <path d="M7 1.6 52 6 7 10.4z" opacity="0.35" />
                <circle cx="6" cy="6" r="4.6" />
              </svg>
            </span>
          ))}
        </div>

        {menuBot && menuAt && (
          <div
            className="galaxy-at menu galaxy-menu"
            style={at({ x: Math.min(Math.max(menuAt.x, MENU_HALF), g.width - MENU_HALF), y: Math.round(menuAt.y + PLANET_RISE * g.planet + WORDS_HEIGHT[g.lines] + 4) })}
          >
            <p className="galaxy-menu-head" id={`${listId}-menu`}>
              <bdi className="galaxy-menu-name">{menuBot.name}</bdi>
              <span className="galaxy-menu-meta">{stateWords(menuBot)}</span>
              {spend?.has(menuBot.id) && (
                <span className="galaxy-menu-meta">{fillTemplate(t('galaxySpentToday'), { usd: formatUsd(spend.get(menuBot.id) ?? 0) })}</span>
              )}
            </p>
            <MenuList
              key={menuBot.id}
              labelledBy={`${listId}-menu`}
              items={menuItems(menuBot)}
              opener={() => refs.current.get(`bot:${menuBot.id}`) ?? null}
              onClose={() => setMenu(null)}
            />
          </div>
        )}
      </div>
    </div>
  );
}
