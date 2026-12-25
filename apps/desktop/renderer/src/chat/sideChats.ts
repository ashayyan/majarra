import { useSyncExternalStore } from 'react';
import type { MajarraBridge } from '../bridge';
import { askSide, closeSide, onSideEvent, stopSide, type SideEvent, type SideRefusal } from './essentialsApi';

export interface SideTurn {
  question: string;
  answer: string;
  state: 'writing' | 'done' | 'broke';
}

/** The questions asked beside one chat. */
export interface SideChat {
  /** Main's name for them, once the first was taken. */
  sideId: string | null;
  turns: readonly SideTurn[];
  /** The question in the box. */
  draft: string;
  /** Why the last question got no answer. It is back in the box. */
  problem: SideRefusal | 'SECRET' | 'FAILED' | null;
  /** Counts the times it was opened: the box takes the focus at each. */
  opened: number;
}

interface Store {
  chats: ReadonlyMap<string, SideChat>;
  heard: Set<() => void>;
  /** What came for a question main has not named here yet. */
  early: SideEvent[];
}

/** By window, not by view: an answer goes on while another chat is on screen. */
const stores = new WeakMap<MajarraBridge, Store>();

function storeOf(bridge: MajarraBridge): Store {
  const known = stores.get(bridge);
  if (known) return known;
  const store: Store = { chats: new Map(), heard: new Set(), early: [] };
  stores.set(bridge, store);
  onSideEvent(bridge, (event) => hear(store, event));
  return store;
}

function write(store: Store, threadId: string, change: (now: SideChat) => SideChat | null): void {
  const now = store.chats.get(threadId);
  if (!now) return;
  const next = new Map(store.chats);
  const changed = change(now);
  if (changed) next.set(threadId, changed);
  else next.delete(threadId);
  store.chats = next;
  store.heard.forEach((tell) => tell());
}

const last = (chat: SideChat, change: (turn: SideTurn) => SideTurn): SideChat => ({ ...chat, turns: chat.turns.map((turn, i) => (i === chat.turns.length - 1 ? change(turn) : turn)) });

function hear(store: Store, event: SideEvent): void {
  const at = [...store.chats].find(([, chat]) => chat.sideId === event.sideId)?.[0];
  if (at === undefined) {
    // Only while an answer to side.ask is on its way can this be one of ours.
    if ([...store.chats.values()].some((chat) => chat.sideId === null && chat.turns.length > 0)) store.early.push(event);
    return;
  }
  write(store, at, (chat) =>
    last(chat, (turn) => (event.type === 'delta' ? { ...turn, answer: turn.answer + event.text } : { ...turn, state: event.type === 'done' ? 'done' : 'broke' })),
  );
}

export const isWriting = (chat: SideChat): boolean => chat.turns.at(-1)?.state === 'writing';

/** Opens the side chat of a chat, or brings its box back. */
export function openSideChat(bridge: MajarraBridge, threadId: string): void {
  const store = storeOf(bridge);
  const now = store.chats.get(threadId) ?? { sideId: null, turns: [], draft: '', problem: null, opened: 0 };
  store.chats = new Map(store.chats).set(threadId, { ...now, opened: now.opened + 1 });
  store.heard.forEach((tell) => tell());
}

export const writeSideDraft = (bridge: MajarraBridge, threadId: string, draft: string): void => write(storeOf(bridge), threadId, (chat) => ({ ...chat, draft, problem: null }));

/** Asks. A question that got no answer is back in the box, with why. */
export async function askOnSide(bridge: MajarraBridge, threadId: string, question: string, secretOk = false): Promise<void> {
  const store = storeOf(bridge);
  const before = store.chats.get(threadId);
  if (!before || isWriting(before) || question.trim() === '') return;
  write(store, threadId, (chat) => ({ ...chat, draft: '', problem: null, turns: [...chat.turns, { question, answer: '', state: 'writing' }] }));
  let r = await askSide(bridge, threadId, before.sideId, question, secretOk);
  // The app was started again since: main knows nothing of the earlier questions.
  if (!r.ok && r.code === 'NOT_FOUND' && before.sideId !== null) r = await askSide(bridge, threadId, null, question, secretOk);
  if (r.ok && 'sideId' in r.data) {
    const { sideId } = r.data;
    const open = store.chats.has(threadId);
    write(store, threadId, (chat) => ({ ...chat, sideId }));
    const early = store.early.filter((event) => event.sideId === sideId);
    store.early = [];
    for (const event of early) hear(store, event);
    // Put away while main was asked.
    if (!open) void closeSide(bridge, sideId);
    return;
  }
  const problem = r.ok ? ('refused' in r.data ? r.data.refused : 'FAILED') : r.code === 'SECRET_IN_TEXT' ? 'SECRET' : 'FAILED';
  write(store, threadId, (chat) => ({ ...chat, turns: chat.turns.slice(0, -1), draft: chat.draft === '' ? question : chat.draft, problem }));
}

export function stopOnSide(bridge: MajarraBridge, chat: SideChat): void {
  if (chat.sideId !== null) void stopSide(bridge, chat.sideId);
}

export function endSideChat(bridge: MajarraBridge, threadId: string): void {
  const store = storeOf(bridge);
  const sideId = store.chats.get(threadId)?.sideId ?? null;
  write(store, threadId, () => null);
  if (sideId !== null) void closeSide(bridge, sideId);
}

export function useSideChat(bridge: MajarraBridge, threadId: string): SideChat | null {
  const store = storeOf(bridge);
  return useSyncExternalStore(
    (tell) => {
      store.heard.add(tell);
      return () => store.heard.delete(tell);
    },
    () => store.chats.get(threadId) ?? null,
  );
}
