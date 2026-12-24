/** The library and the folders, over the bridge: checked here, and never throws. */
import type { BridgeChannel, BridgeRequests, MajarraBridge } from '../bridge';

export interface LibraryItem {
  id: string;
  kind: string;
  title: string;
  name: string;
  source: 'file' | 'board' | 'link';
  boardId: string | null;
  botId: string | null;
  threadId: string | null;
  bytes: number | null;
  at: string;
  kept: boolean;
  /** The file is no longer where it was made. */
  missing: boolean;
  /** A document whose words can be read and edited here. */
  words: boolean;
}
export type LibraryQuery = Omit<BridgeRequests['library.list'], 'before'>;
export type LibraryAction = BridgeRequests['library.act']['action'];

export interface FolderRoot {
  id: string;
  name: string;
  removable: boolean;
}
export interface FolderEntry {
  name: string;
  folder: boolean;
  bytes: number | null;
  at: string | null;
  /** The viewer can show it. */
  opens: boolean;
}
const FOLDER_PROBLEMS = ['gone', 'outside', 'taken', 'bad_name', 'in_use', 'unreadable'] as const;
export type FolderProblem = (typeof FOLDER_PROBLEMS)[number];

type Fields = Record<string, unknown>;
const isFields = (v: unknown): v is Fields => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const number = (v: unknown): number | null => (typeof v === 'number' ? v : null);

async function ask<C extends BridgeChannel>(bridge: MajarraBridge, channel: C, payload: BridgeRequests[C]): Promise<{ data: Fields } | { code: string }> {
  let answer: unknown;
  try {
    answer = await bridge.invoke(channel, payload);
  } catch {
    return { code: 'UNAVAILABLE' };
  }
  if (!isFields(answer)) return { code: 'BAD_RESPONSE' };
  if (answer.ok === true && isFields(answer.data)) return { data: answer.data };
  return { code: (isFields(answer.error) && text(answer.error.code)) || 'BAD_RESPONSE' };
}

function readItem(v: unknown): LibraryItem | null {
  if (!isFields(v)) return null;
  const { id, kind, title, name, at } = v;
  const source = v.source === 'board' || v.source === 'link' ? v.source : 'file';
  if (typeof id !== 'string' || typeof kind !== 'string' || typeof title !== 'string' || typeof name !== 'string' || typeof at !== 'string') return null;
  return { id, kind, title, name, source, at, boardId: text(v.boardId), botId: text(v.botId), threadId: text(v.threadId), bytes: number(v.bytes), kept: v.kept === true, missing: v.missing === true, words: v.words === true };
}

/** One page of what was made, the newest first; null when it could not be read. */
export async function libraryPage(bridge: MajarraBridge, query: LibraryQuery, before?: string): Promise<{ items: LibraryItem[]; more: boolean } | null> {
  const answer = await ask(bridge, 'library.list', { ...query, ...(before !== undefined && { before }) });
  if (!('data' in answer) || !Array.isArray(answer.data.items)) return null;
  return { items: answer.data.items.map(readItem).filter((i) => i !== null), more: answer.data.more === true };
}

/** What became of it: done, no longer there, in use now, or it did not work. */
export async function libraryAct(bridge: MajarraBridge, id: string, action: LibraryAction): Promise<'done' | 'gone' | 'in_use' | 'failed'> {
  const answer = await ask(bridge, 'library.act', { id, action });
  if ('data' in answer) return 'done';
  return answer.code === 'NOT_FOUND' ? 'gone' : answer.code === 'BUSY' ? 'in_use' : 'failed';
}

const readRoot = (v: unknown): FolderRoot | null => (isFields(v) && typeof v.id === 'string' && typeof v.name === 'string' ? { id: v.id, name: v.name, removable: v.removable === true } : null);

async function roots<C extends 'folder.roots' | 'folder.add' | 'folder.remove'>(bridge: MajarraBridge, channel: C, payload: BridgeRequests[C]): Promise<FolderRoot[] | null> {
  const answer = await ask(bridge, channel, payload);
  return 'data' in answer && Array.isArray(answer.data.roots) ? answer.data.roots.map(readRoot).filter((r) => r !== null) : null;
}
/** The folders that can be looked through; null when they could not be read. */
export const folderRoots = (bridge: MajarraBridge, threadId: string | null) => roots(bridge, 'folder.roots', { threadId });
/** Main's own dialog adds one. */
export const addFolder = (bridge: MajarraBridge) => roots(bridge, 'folder.add', {});
export const removeFolder = (bridge: MajarraBridge, id: string) => roots(bridge, 'folder.remove', { id });

const problemOf = (answer: { data: Fields } | { code: string }): FolderProblem =>
  'data' in answer ? (FOLDER_PROBLEMS.find((p) => p === answer.data.problem) ?? 'unreadable') : answer.code === 'NOT_FOUND' ? 'gone' : answer.code === 'BUSY' ? 'in_use' : 'unreadable';

function readEntry(v: unknown): FolderEntry | null {
  if (!isFields(v) || typeof v.name !== 'string' || v.name === '') return null;
  return { name: v.name, folder: v.folder === true, bytes: number(v.bytes), at: text(v.at), opens: v.opens === true };
}

export async function folderEntries(bridge: MajarraBridge, root: string, path: string): Promise<{ ok: true; entries: FolderEntry[]; more: boolean } | { ok: false; problem: FolderProblem }> {
  const answer = await ask(bridge, 'folder.list', { root, path });
  if (!('data' in answer) || answer.data.ok !== true || !Array.isArray(answer.data.entries)) return { ok: false, problem: problemOf(answer) };
  return { ok: true, entries: answer.data.entries.map(readEntry).filter((e) => e !== null), more: answer.data.more === true };
}

/** Null when it was done. */
export async function folderAct(bridge: MajarraBridge, act: BridgeRequests['folder.act']): Promise<FolderProblem | null> {
  const answer = await ask(bridge, 'folder.act', act);
  return 'data' in answer && answer.data.ok === true ? null : problemOf(answer);
}
