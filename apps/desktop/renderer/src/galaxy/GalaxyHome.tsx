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
import { useLocale, useT, type Locale, type MessageKey } from '../i18n';
import type { ThreadSummary } from '../bridge';
import { Badge, Dunes, Planet, PixelIcon, Starfield, Suhail, useReducedMotion, type BadgeArt, type SkinArt } from '../sprites';
import type { EquippedView } from '../bridge';
import { comet, type Pixel } from '../sprites/art';
import { Pixels } from '../sprites/Pixels';
import { fillTemplate, formatUsd, type BotState, type BotView, type RoomView } from './model';
import type { Handoff } from './live';
import {
  bodyAt,
  COMET_STEP_MS,
  COMET_STEPS,
  cometAt,
  linkDots,
  nextStepIn,
  orbitDots,
  skyStars,
  PLANET_FRAME,
  skyGeometry,
  type Point,
} from './layout';

const STATE_WORD: Record<BotState, MessageKey> = {
  idle: 'botStateIdle',
  thinking: 'botStateThinking',
  waiting: 'botStateWaiting',
  error: 'botStateError',
};

const LISTS: Record<Locale, Intl.ListFormat> = {
  ar: new Intl.ListFormat('ar', { type: 'conjunction', style: 'long' }),
  en: new Intl.ListFormat('en', { type: 'conjunction', style: 'long' }),
};

/** Until the sky is measured (and in jsdom, which has no layout): a 1280x800 window's sky. */
const FALLBACK = { width: 760, height: 440 };
const HOLD_KEY = 'majarra.galaxy.hold';
/** About how tall a planet's menu is (three items), to place it under or over the planet. */
const MENU_HEIGHT = 170;

const COMET_ART = comet();

/** "Your turn" mark over a planet waiting for you: a gold speech bubble with a pixel "!". */
const WAIT_ROWS = ['#######', '###.###', '###.###', '###.###', '#######', '###.###', '#######', '.##....', '.#.....'];
const WAIT_ART: Pixel[] = WAIT_ROWS.flatMap((row, y) =>
  [...row].flatMap((ch, x): Pixel[] => {
    if (ch === '#') return [{ x, y, fill: 'var(--gold)' }];
    return y < 7 && ch === '.' ? [{ x, y, fill: 'var(--night)' }] : [];
  }),
);

/** Sun glow: three stepped discs of gold, one pixel each, no gradient (BRAND.md §5). */
function corona(r: number): Pixel[] {
  const out: Pixel[] = [];
  const R = Math.ceil(r);
  for (let y = -R; y <= R; y++) {
    for (let x = -R; x <= R; x++) {
      const d = Math.hypot(x, y);
      if (d > r) continue;
      out.push({ x, y, fill: 'var(--gold)', o: d <= r * 0.5 ? 0.16 : d <= r * 0.75 ? 0.1 : 0.06 });
    }
  }
  return out;
}

export interface GalaxyHomeProps {
  /** Suhail's opening words for the time of day ("صباح الخير."), said before the sky's news. */
  greeting?: string;
  bots: readonly BotView[];
  rooms: readonly RoomView[];
  /** Rail threads, newest first: a bot's latest chat to continue. */
  threads: readonly ThreadSummary[];
  /** Comets in flight (room hand-offs). */
  handoffs: readonly Handoff[];
  /** What each bot spent today, in USD. */
  spend?: ReadonlyMap<string, number>;
  onOpenMemory?: (() => void) | undefined;
  memoryOpen?: boolean;
  onOpenThread: (thread: ThreadSummary) => void;
  onChatBot: (botId: string) => void;
  onEditBot: (botId: string) => void;
  onChatRoom: (roomId: string) => void;
  onAddBot?: (() => void) | undefined;
  reducedMotion?: boolean;
  /** Season rewards worn (2026-12-17): the galaxy's theme, and a skin or a badge per bot. */
  look?: EquippedView;
}

/** One line in Suhail's voice: who is waiting for you, who is working, who stopped. */
export function skySaying(
  bots: readonly BotView[],
  t: (key: MessageKey) => string,
  locale: Locale,
): string {
  if (bots.length === 0) return t('galaxySayNoBots');
  const names = (state: BotState) => bots.filter((b) => b.state === state).map((b) => b.name);
  const line = (list: string[], one: MessageKey, many: MessageKey) =>
    list.length === 0
      ? []
      : [
          list.length === 1
            ? fillTemplate(t(one), { name: list[0] ?? '' })
            : fillTemplate(t(many), { names: LISTS[locale].format(list) }),
        ];
  const parts = [
    ...line(names('waiting'), 'galaxySayWaitingOne', 'galaxySayWaitingMany'),
    ...line(names('thinking'), 'galaxySayWorkingOne', 'galaxySayWorkingMany'),
    ...line(names('error'), 'galaxySayErrorOne', 'galaxySayErrorMany'),
  ];
  return parts.length > 0 ? parts.join(' ') : t('galaxySayQuiet');
}

type Item = { kind: 'sun' } | { kind: 'bot'; bot: BotView } | { kind: 'room'; room: RoomView } | { kind: 'add' };

/**
 * The galaxy home (P2-F1, UX.md §3 "Home"): you as the Sun, your bots as planets on tilted
 * orbits that turn in steps, rooms as dotted constellations between their members, a gold ring
 * and a "your turn" mark on a bot waiting for you, a pulsing halo on one that works, and a comet
 * when a room hands the turn from one member to the next.
 *
 * Motion costs nothing between steps: a single timeout wakes for the next orbit step (or comet
 * step) and nothing else runs. The orbits hold still while the pointer or focus is in the sky,
 * while the window is hidden, when the person holds the sky, and always under reduced motion
 * (then the comet is a still mark halfway along, and the pulse is its first frame).
 *
 * For screen readers it is a list of buttons, the Sun first, then each bot ("الباحث، يشتغل"),
 * then the rooms; arrow keys move between them in reading order (mirrored in Arabic).
 */
export function GalaxyHome({
  greeting,
  bots,
  rooms,
  threads,
  handoffs,
  spend,
  onOpenMemory,
  memoryOpen = false,
  onOpenThread,
  onChatBot,
  onEditBot,
  onChatRoom,
  onAddBot,
  reducedMotion,
  look,
}: GalaxyHomeProps) {
  const t = useT();
  const locale = useLocale();
  const still = useReducedMotion(reducedMotion);
  const listId = useId();
  const skyRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(FALLBACK);
  const g = useMemo(() => skyGeometry(size.width, size.height, bots.length), [size, bots.length]);
  const dots = useMemo(() => orbitDots(g), [g]);
  const stars = useMemo(() => skyStars(g), [g]);

  useLayoutEffect(() => {
    const el = skyRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const read = () => {
      const { width, height } = el.getBoundingClientRect();
      if (width > 0 && height > 0) {
        setSize((old) =>
          Math.round(old.width) === Math.round(width) && Math.round(old.height) === Math.round(height)
            ? old
            : { width: Math.round(width), height: Math.round(height) },
        );
      }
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
  const toggleHold = () => {
    setHold((h) => {
      try {
        localStorage.setItem(HOLD_KEY, h ? '0' : '1');
      } catch {
        // A full or blocked store only loses the choice for next time.
      }
      return !h;
    });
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
      let wait = turning ? nextStepIn(g, elapsedNow()) : Infinity;
      if (flying) {
        const now = Date.now();
        for (const h of handoffs) {
          const age = now - h.at;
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
  }, [turning, flying, g, handoffs]);

  // --- Where everything is ---------------------------------------------------------------------
  const pos = useMemo(() => {
    const map = new Map<string, Point>();
    bots.forEach((b, i) => {
      const slot = g.slots[i];
      if (slot) map.set(b.id, bodyAt(g, slot, still ? 0 : clock.elapsed));
    });
    return map;
  }, [bots, g, clock.elapsed, still]);

  const [litRoom, setLitRoom] = useState<string | null>(null);
  const links = rooms.map((room) => {
    const pts = room.botIds.flatMap((id) => {
      const p = pos.get(id);
      return p ? [p] : [];
    });
    let d = '';
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      if (a && b) d += linkDots(a, b, g.s);
    }
    return { id: room.id, d };
  });

  // --- Keyboard: one tab stop, arrows in reading order ------------------------------------------
  const items: Item[] = [
    { kind: 'sun' },
    ...bots.map((bot): Item => ({ kind: 'bot', bot })),
    ...(bots.length === 0 && onAddBot ? [{ kind: 'add' } as Item] : []),
    ...rooms.map((room): Item => ({ kind: 'room', room })),
  ];
  const keyOf = (item: Item) =>
    item.kind === 'bot' ? `bot:${item.bot.id}` : item.kind === 'room' ? `room:${item.room.id}` : item.kind;
  const [activeKey, setActiveKey] = useState('sun');
  const active = items.some((i) => keyOf(i) === activeKey) ? activeKey : 'sun';
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const focusItem = (key: string) => {
    setActiveKey(key);
    refs.current.get(key)?.focus();
  };
  const onListKey = (e: ReactKeyboardEvent) => {
    if (menu) return;
    const rtl = locale === 'ar';
    const next = ['ArrowDown', rtl ? 'ArrowLeft' : 'ArrowRight'];
    const prev = ['ArrowUp', rtl ? 'ArrowRight' : 'ArrowLeft'];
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
  const menuRef = useRef<HTMLDivElement>(null);
  const closeMenu = (refocus: boolean) => {
    const id = menu;
    setMenu(null);
    if (refocus && id) refs.current.get(`bot:${id}`)?.focus();
  };
  useEffect(() => {
    if (!menu) return;
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (menuRef.current?.contains(target) || refs.current.get(`bot:${menu}`)?.contains(target)) return;
      setMenu(null);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [menu]);
  const onMenuKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const entries = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const at = entries.indexOf(document.activeElement as HTMLElement);
    let to = -1;
    if (e.key === 'ArrowDown') to = (at + 1) % entries.length;
    else if (e.key === 'ArrowUp') to = (at - 1 + entries.length) % entries.length;
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = entries.length - 1;
    else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeMenu(true);
      return;
    } else if (e.key === 'Tab') {
      setMenu(null);
      return;
    }
    if (to < 0) return;
    e.preventDefault();
    entries[to]?.focus();
  };
  const latestThread = (botId: string) => threads.find((th) => th.botId === botId) ?? null;
  const act = (run: () => void) => () => {
    setMenu(null);
    run();
  };

  // --- Drawing ---------------------------------------------------------------------------------
  const s = g.s;
  const frame = PLANET_FRAME * s;
  const at = (p: Point, z?: number): CSSProperties =>
    ({ '--x': `${p.x}px`, '--y': `${p.y}px`, ...(z === undefined ? {} : { zIndex: z }) }) as CSSProperties;
  const artW = Math.floor(g.width / s);
  const artH = Math.floor(g.height / s);
  const glow = useMemo(() => corona(15 * 1.15), []);
  const stateWord = (b: BotView) => t(STATE_WORD[b.state]);
  const named = (b: BotView) => fillTemplate(t('galaxyPlanetName'), { name: b.name, state: stateWord(b) });
  const saying = skySaying(bots, t, locale);

  const comets = handoffs.flatMap((h) => {
    const a = pos.get(h.from);
    const b = pos.get(h.to);
    if (!a || !b) return [];
    const step = still ? COMET_STEPS / 2 : Math.floor((clock.now - h.at) / COMET_STEP_MS);
    if (step >= COMET_STEPS) return [];
    return [{ id: h.id, p: cometAt(a, b, step, s), toward: b.x >= a.x ? 1 : -1 }];
  });

  const menuAt = (() => {
    if (!menuBot) return null;
    const p = pos.get(menuBot.id);
    if (!p) return null;
    // Under the planet when it fits, else over it; the sky does not clip it either way.
    const below = p.y + frame / 2 + MENU_HEIGHT + 30 <= g.height || p.y - frame / 2 - MENU_HEIGHT < 0;
    const x = Math.min(Math.max(p.x, 130), g.width - 130);
    return { x, y: below ? p.y + frame / 2 + 30 : p.y - frame / 2 - 6, below };
  })();

  return (
    <div className="galaxy" data-turning={turning || undefined} data-still={still || undefined} data-look={look?.theme ?? undefined}>
      <p className="galaxy-say" aria-live="polite">
        {greeting ? `${greeting} ${saying}` : saying}
      </p>
      <div
        ref={skyRef}
        className="galaxy-sky"
        style={{ '--s': `${s}px` } as CSSProperties}
        onPointerEnter={() => setPointerIn(true)}
        onPointerLeave={() => setPointerIn(false)}
        onFocus={() => setFocusIn(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocusIn(false);
        }}
      >
        <div className="galaxy-backdrop" aria-hidden="true">
          <Starfield scale={s} className="galaxy-stars" />
        </div>
        <svg
          className="galaxy-art"
          width={artW * s}
          height={artH * s}
          viewBox={`0 0 ${artW} ${artH}`}
          shapeRendering="crispEdges"
          aria-hidden="true"
          focusable="false"
        >
          <path className="galaxy-haze" d={stars.haze} />
          <path className="galaxy-dust" d={stars.dust} />
          <path className="galaxy-star" d={stars.bright} />
          <path className="galaxy-orbit galaxy-orbit--far" d={dots.far} />
          <g transform={`translate(${g.cx / s} ${g.cy / s})`}>
            <Pixels pixels={glow} />
          </g>
          {links.map((l, i) => (
            <path
              key={l.id}
              className="galaxy-link"
              data-room={l.id}
              data-lit={litRoom === l.id || undefined}
              data-style={i % 3}
              d={l.d}
            />
          ))}
          <path className="galaxy-orbit galaxy-orbit--near" d={dots.near} />
        </svg>

        <ul id={listId} className="galaxy-list" aria-label={t('galaxySkyLabel')} onKeyDown={onListKey}>
          <li className="galaxy-at galaxy-sun" style={at({ x: g.cx, y: g.cy }, g.cy)}>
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
              <Suhail scale={s + 1} reducedMotion={still} />
              <span className="galaxy-sun-name">{t('galaxyYou')}</span>
            </button>
          </li>

          {bots.map((bot) => {
            const p = pos.get(bot.id);
            if (!p) return null;
            const key = `bot:${bot.id}`;
            const open = menu === bot.id;
            return (
              <li
                key={bot.id}
                className="galaxy-at galaxy-planet"
                data-state={bot.state}
                data-far={p.y < g.cy || undefined}
                data-edge={p.x < 84 ? 'start' : p.x > g.width - 84 ? 'end' : undefined}
                style={at(p, open ? 9999 : p.y)}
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
                  aria-haspopup="menu"
                  aria-expanded={open}
                  data-bot={bot.id}
                  onFocus={() => setActiveKey(key)}
                  onClick={() => setMenu(open ? null : bot.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown' && e.altKey) {
                      e.preventDefault();
                      setMenu(bot.id);
                    }
                  }}
                >
                  <Planet
                    color={bot.color}
                    {...(bot.state === 'idle'
                      ? { state: 'idle' as const }
                      : { state: bot.state, label: stateWord(bot) })}
                    scale={s}
                    reducedMotion={still}
                    className="galaxy-planet-art"
                    skin={look?.skins[bot.id] as SkinArt | undefined}
                  />
                  {look?.badges[bot.id] && <Badge id={look.badges[bot.id] as BadgeArt} scale={s} className="galaxy-badge" />}
                  {bot.state === 'waiting' && (
                    <svg
                      className="sprite galaxy-wait"
                      width={7 * s}
                      height={9 * s}
                      viewBox="0 0 7 9"
                      shapeRendering="crispEdges"
                      aria-hidden="true"
                      focusable="false"
                    >
                      <Pixels pixels={WAIT_ART} />
                    </svg>
                  )}
                  {/* The name isolates inside, so the label keeps the sky's direction for its placement. */}
                  <span className="galaxy-planet-name">
                    <bdi>{bot.name}</bdi>
                  </span>
                  {bot.state !== 'idle' && <span className="galaxy-planet-state">{stateWord(bot)}</span>}
                </button>
              </li>
            );
          })}

          {bots.length === 0 && onAddBot && (
            <li className="galaxy-at galaxy-add" style={at({ x: g.cx, y: g.cy + (g.rings[0]?.ry ?? 0) }, 5000)}>
              <button
                type="button"
                ref={(el) => {
                  if (el) refs.current.set('add', el);
                  else refs.current.delete('add');
                }}
                className="btn btn-ghost btn-small"
                data-bot-add=""
                tabIndex={active === 'add' ? 0 : -1}
                aria-haspopup="dialog"
                onFocus={() => setActiveKey('add')}
                onClick={onAddBot}
              >
                <PixelIcon name="plus" scale={2} />
                <span>{t('addFirstBot')}</span>
              </button>
            </li>
          )}

          {rooms.length > 0 && (
            <li className="galaxy-rooms">
              <ul className="galaxy-rooms-list" aria-label={t('roomsNav')}>
                {rooms.map((room, i) => {
                  const key = `room:${room.id}`;
                  const members = room.botIds.flatMap((id) => bots.filter((b) => b.id === id).map((b) => b.name));
                  return (
                    <li key={room.id}>
                      <button
                        type="button"
                        ref={(el) => {
                          if (el) refs.current.set(key, el);
                          else refs.current.delete(key);
                        }}
                        className="galaxy-room"
                        data-style={i % 3}
                        tabIndex={active === key ? 0 : -1}
                        aria-label={fillTemplate(t('galaxyRoomName'), {
                          name: room.name,
                          members: LISTS[locale].format(members),
                        })}
                        onFocus={() => {
                          setActiveKey(key);
                          setLitRoom(room.id);
                        }}
                        onBlur={() => setLitRoom(null)}
                        onPointerEnter={() => setLitRoom(room.id)}
                        onPointerLeave={() => setLitRoom(null)}
                        onClick={() => onChatRoom(room.id)}
                      >
                        <span className="galaxy-room-mark" aria-hidden="true" />
                        <span dir="auto">{room.name}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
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
              <svg
                className="sprite galaxy-comet-art"
                width={12 * (s + 2)}
                height={5 * (s + 2)}
                viewBox="0 0 12 5"
                shapeRendering="crispEdges"
                focusable="false"
              >
                <Pixels pixels={COMET_ART} />
              </svg>
            </span>
          ))}
        </div>

        <Dunes scale={s + 1} className="galaxy-dunes" />

        {menuBot && menuAt && (
          <div
            ref={menuRef}
            className="galaxy-at galaxy-menu"
            data-below={menuAt.below || undefined}
            style={at({ x: menuAt.x, y: menuAt.y }, 10000)}
            onKeyDown={onMenuKey}
          >
            <p className="galaxy-menu-head" id={`${listId}-menu`}>
              <span className="galaxy-menu-name">
                <bdi>{menuBot.name}</bdi>
              </span>
              <span className="galaxy-menu-meta">{stateWord(menuBot)}</span>
              {spend?.has(menuBot.id) && (
                <span className="galaxy-menu-meta num-small">
                  {fillTemplate(t('galaxySpentToday'), { usd: formatUsd(spend.get(menuBot.id) ?? 0) })}
                </span>
              )}
            </p>
            <div role="menu" aria-labelledby={`${listId}-menu`} className="galaxy-menu-items">
              {(() => {
                const thread = latestThread(menuBot.id);
                return thread ? (
                  <button
                    type="button"
                    role="menuitem"
                    tabIndex={-1}
                    className="galaxy-menu-item"
                    onClick={act(() => onOpenThread(thread))}
                  >
                    <PixelIcon name="resume" scale={2} />
                    <span>{t('galaxyContinue')}</span>
                  </button>
                ) : null;
              })()}
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                className="galaxy-menu-item"
                onClick={act(() => onChatBot(menuBot.id))}
              >
                <PixelIcon name="chat" scale={2} />
                <span>{fillTemplate(t('botChatWith'), { name: menuBot.name })}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                className="galaxy-menu-item"
                onClick={act(() => onEditBot(menuBot.id))}
              >
                <PixelIcon name="edit" scale={2} />
                <span>{fillTemplate(t('galaxyEdit'), { name: menuBot.name })}</span>
              </button>
            </div>
          </div>
        )}

        {!still && bots.length > 0 && (
          <button
            type="button"
            className="btn btn-ghost btn-small galaxy-hold"
            aria-pressed={hold}
            onClick={toggleHold}
          >
            {t('galaxyHold')}
          </button>
        )}
      </div>
    </div>
  );
}

