import { createContext, useContext, useMemo, useSyncExternalStore } from 'react';
import type { MessageKey } from '../i18n';
import type { ShellLayout } from './useShellLayout';

/**
 * The work panel beside the chat: what is open in it, on which tab and how wide.
 *
 * The chat owns what the tabs hold and renders it through WorkPanelSlot; each tab has one element
 * for the app's life (`host`), so a terminal keeps its session while the panel closes, moves or
 * covers the screen. The store only knows which tabs have something in them.
 */

/** To add a tab, add a line here; the chat fills it with `<WorkPanelSlot tab="…">`. */
export const WORK_TABS = [
  { id: 'plan', name: 'workTabPlan' },
  { id: 'team', name: 'teamTab' },
  { id: 'browser', name: 'workTabBrowser' },
  { id: 'files', name: 'workTabFiles' },
  { id: 'board', name: 'boardTab' },
  { id: 'changes', name: 'codeOpen' },
  { id: 'terminal', name: 'terminalOpen' },
  { id: 'side', name: 'chatSideTab' },
] as const satisfies readonly { id: string; name: MessageKey }[];

export type WorkTab = (typeof WORK_TABS)[number]['id'];

export const WORK_PANEL_MIN = 360;
export const WORK_PANEL_MAX = 720;
export const WORK_PANEL_DEFAULT = 440;
/** The sidebar's column (shell.css, --side-w), and the least width a chat can be read at beside the panel. */
const SIDE_W = 268;
const CHAT_MIN = { wide: 400, compact: 360 } as const;

/** The widest the panel can be in this window. Under 1100 px it has the sidebar's place as well. */
export function panelRoom(layout: ShellLayout, windowWidth: number): number {
  if (layout === 'narrow') return WORK_PANEL_MAX;
  const free = layout === 'wide' ? windowWidth - SIDE_W - CHAT_MIN.wide : windowWidth - CHAT_MIN.compact;
  return Math.min(WORK_PANEL_MAX, Math.max(WORK_PANEL_MIN, free));
}

const WIDTH_KEY = 'majarra.work-panel.width';
const OPENED_KEY = 'majarra.work-panel.opened';
/** Chats whose plan has opened the panel; older ones drop off the list. */
const OPENED_MAX = 200;

/** What one chat had open. */
interface Memo {
  open: boolean;
  tab: WorkTab;
}
const SHUT: Memo = Object.freeze({ open: false, tab: 'plan' });

export interface WorkPanelSnapshot {
  width: number;
  /** The tabs with something in them now, and whether that something waits for the person. */
  filled: ReadonlyMap<WorkTab, boolean>;
  chats: ReadonlyMap<string, Memo>;
}

export interface WorkPanelStore {
  get(): WorkPanelSnapshot;
  subscribe(onChange: () => void): () => void;
  /** The tab's own element, the same one for the app's life. */
  host(tab: WorkTab): HTMLElement;
  /** Marks a tab as having content until the returned function runs. */
  fill(tab: WorkTab, needsYou: boolean): () => void;
  show(chat: string, tab: WorkTab): void;
  close(chat: string): void;
  /** The person put this tab's content away: go to the next tab, or shut the panel after the last. */
  leave(chat: string, tab: WorkTab): void;
  /** Opens the panel the first time `key` comes by, and never again, restarts included. */
  once(key: string, chat: string, tab: WorkTab): void;
  /** A new chat got its own id: what it had open goes with it. */
  carry(from: string, to: string): void;
  setWidth(px: number): void;
}

const clampWidth = (px: number) => Math.min(WORK_PANEL_MAX, Math.max(WORK_PANEL_MIN, Math.round(px)));

// Storage can be full or blocked: the panel then keeps its choices for this window only.
function load(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function save(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Kept in memory.
  }
}

function loadWidth(): number {
  const px = Number(load(WIDTH_KEY) ?? Number.NaN);
  return Number.isFinite(px) ? clampWidth(px) : WORK_PANEL_DEFAULT;
}

function loadOpened(): string[] {
  try {
    const list: unknown = JSON.parse(load(OPENED_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((k): k is string => typeof k === 'string').slice(-OPENED_MAX) : [];
  } catch {
    return [];
  }
}

export function createWorkPanelStore(): WorkPanelStore {
  let now: WorkPanelSnapshot = { width: loadWidth(), filled: new Map(), chats: new Map() };
  let opened = loadOpened();
  const listeners = new Set<() => void>();
  const hosts = new Map<WorkTab, HTMLElement>();
  const fills = new Map<symbol, { tab: WorkTab; needsYou: boolean }>();

  const set = (next: Partial<WorkPanelSnapshot>) => {
    now = { ...now, ...next };
    for (const listener of [...listeners]) listener();
  };
  const remember = (chat: string, memo: Memo) => set({ chats: new Map(now.chats).set(chat, memo) });
  const refill = () => {
    const filled = new Map<WorkTab, boolean>();
    for (const { tab, needsYou } of fills.values()) filled.set(tab, needsYou || (filled.get(tab) ?? false));
    set({ filled });
  };

  const store: WorkPanelStore = {
    get: () => now,
    subscribe(onChange) {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    host(tab) {
      const known = hosts.get(tab);
      if (known) return known;
      const el = document.createElement('div');
      el.className = 'work-host';
      hosts.set(tab, el);
      return el;
    },
    fill(tab, needsYou) {
      const key = Symbol(tab);
      fills.set(key, { tab, needsYou });
      refill();
      return () => {
        fills.delete(key);
        refill();
      };
    },
    show: (chat, tab) => remember(chat, { open: true, tab }),
    close: (chat) => remember(chat, { ...(now.chats.get(chat) ?? SHUT), open: false }),
    leave(chat, tab) {
      const next = WORK_TABS.find((t) => t.id !== tab && now.filled.has(t.id));
      const memo = now.chats.get(chat) ?? SHUT;
      if (memo.tab === tab) remember(chat, next ? { ...memo, tab: next.id } : SHUT);
    },
    once(key, chat, tab) {
      if (opened.includes(key)) return;
      opened = [...opened, key].slice(-OPENED_MAX);
      save(OPENED_KEY, JSON.stringify(opened));
      store.show(chat, tab);
    },
    carry(from, to) {
      const memo = now.chats.get(from);
      if (!memo || from === to) return;
      const chats = new Map(now.chats).set(to, memo);
      chats.delete(from);
      set({ chats });
    },
    setWidth(px) {
      const width = clampWidth(px);
      if (width === now.width) return;
      save(WIDTH_KEY, String(width));
      set({ width });
    },
  };
  return store;
}

export interface WorkPanelPlace {
  store: WorkPanelStore;
  /** The chat on screen: its id, or a name for a new chat that has none yet. */
  chat: string;
  /** Another screen covers the chat, so its panel is away too. */
  covered: boolean;
  /** The panel would cover the whole window (under 760 px): then only the person opens it. */
  onlyAsked?: boolean;
}

/** Set by the shell. Without it a chat shows the same content in place. */
export const WorkPanelContext = createContext<WorkPanelPlace | null>(null);

export interface WorkPanelView {
  /** The tabs that have something in them, in order. */
  tabs: readonly (typeof WORK_TABS)[number][];
  tab: WorkTab;
  open: boolean;
  /** Another screen covers the chat and its panel. */
  covered: boolean;
  width: number;
  /** Something in the panel waits for the person. */
  needsYou: boolean;
  show: (tab: WorkTab) => void;
  close: () => void;
  leave: (tab: WorkTab) => void;
  /** Opens it by itself, one time for `key`. */
  once: (key: string, tab: WorkTab) => void;
  /** Opens it by itself: its content waits for the person now. */
  bring: (tab: WorkTab) => void;
  setWidth: (px: number) => void;
}

const NOTHING: WorkPanelSnapshot = Object.freeze({ width: WORK_PANEL_DEFAULT, filled: new Map(), chats: new Map() });
const readNothing = () => NOTHING;
const never = () => () => undefined;

const isOpen = (snap: WorkPanelSnapshot, chat: string, covered: boolean) => (snap.chats.get(chat)?.open ?? false) && snap.filled.size > 0 && !covered;

/** Whether the panel is on screen, for the shell, which sets the context itself. */
export function usePanelOpen({ store, chat, covered }: WorkPanelPlace): boolean {
  const read = () => isOpen(store.get(), chat, covered);
  return useSyncExternalStore(store.subscribe, read, read);
}

/** The panel of one chat. */
export function useWorkPanel(chat: string): WorkPanelView {
  const place = useContext(WorkPanelContext);
  const store = place?.store;
  const get = store?.get ?? readNothing;
  const snap = useSyncExternalStore(store?.subscribe ?? never, get, get);
  const covered = place?.covered ?? true;
  const onlyAsked = place?.onlyAsked ?? false;
  return useMemo(() => {
    const memo = snap.chats.get(chat) ?? SHUT;
    const tabs = WORK_TABS.filter((t) => snap.filled.has(t.id));
    return {
      tabs,
      tab: tabs.some((t) => t.id === memo.tab) ? memo.tab : (tabs[0]?.id ?? memo.tab),
      open: isOpen(snap, chat, covered),
      covered,
      width: snap.width,
      needsYou: [...snap.filled.values()].some(Boolean),
      show: (tab) => store?.show(chat, tab),
      close: () => store?.close(chat),
      leave: (tab) => store?.leave(chat, tab),
      once: (key, tab) => {
        if (!onlyAsked) store?.once(key, chat, tab);
      },
      bring: (tab) => {
        if (!onlyAsked) store?.show(chat, tab);
      },
      setWidth: (px) => store?.setWidth(px),
    };
  }, [snap, chat, covered, onlyAsked, store]);
}

/** The panel of the chat on screen, for what is inside that chat; null where there is no panel. */
export function useThisWorkPanel(): WorkPanelView | null {
  const place = useContext(WorkPanelContext);
  const view = useWorkPanel(place?.chat ?? '');
  return place ? view : null;
}
