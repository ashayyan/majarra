/**
 * God mode over the bridge (2026-12-17). Checked and never throws, like pc/api.ts. Only the person
 * turns it on, from the warning screen with the typed phrase; main checks the phrase again.
 */
import {
  GOD_MODE_CAP_MAX,
  GOD_MODE_CURRENCIES,
  JOB_GOAL_MAX,
  JOB_ITEMS_MAX,
  PARKED_KINDS,
  type BridgeChannel,
  type BridgeRequests,
  type GodModeScope,
  type GodModeSession,
  type GodModeView,
  type JobItemView,
  type MajarraBridge,
  type ParkedKind,
} from '../bridge';
import type { GodModeTarget } from '../featureRequests';
import { translate, type MessageKey } from '../i18n';
import { readItem } from '../jobs/api';

export type GodResult<T> = { ok: true; value: T } | { ok: false; code: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

const fold = (s: string): string =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s.!,]+/g, ' ')
    .trim();

/** The typed phrase, as shared/god-mode.ts's godPhraseMatches reads it. */
export function godPhraseMatches(typed: string): boolean {
  return fold(typed) === fold(translate('godPhrase'));
}

function readScope(raw: unknown): GodModeScope | null {
  if (!isRecord(raw)) return null;
  if (raw.kind === 'chat' && typeof raw.threadId === 'string' && Object.keys(raw).length === 2) return { kind: 'chat', threadId: raw.threadId };
  if (raw.kind === 'bot' && typeof raw.botId === 'string' && Object.keys(raw).length === 2) return { kind: 'bot', botId: raw.botId };
  return null;
}

const money = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= GOD_MODE_CAP_MAX;
const isTime = (v: unknown): v is string => typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v));

const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const textOrNull = (v: unknown, max: number): v is string | null => v === null || isText(v, max);
const isRef = (v: unknown): v is string => isText(v, 64) && v !== '';
const refOrNull = (v: unknown): v is string | null => v === null || isRef(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => (list as readonly unknown[]).includes(v);

const THIS_PC: GodModeTarget = { kind: 'pc' };

function readTarget(raw: unknown): GodModeTarget | null {
  if (!isRecord(raw)) return null;
  if (raw.kind === 'pc') return THIS_PC;
  return raw.kind === 'machine' && isRef(raw.machineId) ? { kind: 'machine', machineId: raw.machineId } : null;
}

/** A session with where it works, whether it is paused and how many steps wait: all three are always there. */
export type GodSession = Required<GodModeSession>;
export interface GodView extends GodModeView {
  sessions: GodSession[];
}

function readSession(raw: unknown): GodSession | null {
  if (!isRecord(raw)) return null;
  const { id, scope, startedAt, endsAt, untilJobEnd, cap, currency, spent, status = 'on', waiting = 0 } = raw;
  const s = readScope(scope);
  const target = raw.target === undefined ? THIS_PC : readTarget(raw.target);
  if (!isRef(id) || s === null || target === null || !(status === 'on' || status === 'paused') || !isCount(waiting)) return null;
  if (!isTime(startedAt) || !isTime(endsAt) || typeof untilJobEnd !== 'boolean' || !money(cap) || !money(spent)) return null;
  if (!oneOf(GOD_MODE_CURRENCIES, currency)) return null;
  return { id, scope: s, target, status, waiting, startedAt, endsAt, untilJobEnd, cap, currency, spent };
}

/** Every item read, or null when one is off-shape. */
function readAll<T>(raw: unknown, max: number, read: (item: unknown) => T | null): T[] | null {
  if (!Array.isArray(raw) || raw.length > max) return null;
  const list = raw.map(read);
  return list.some((item) => item === null) ? null : (list as T[]);
}

export function readGodView(raw: unknown): GodView | null {
  if (!isRecord(raw) || typeof raw.paymentReady !== 'boolean') return null;
  const sessions = readAll(raw.sessions, 32, readSession);
  return sessions === null ? null : { sessions, paymentReady: raw.paymentReady };
}

/** Mirror packages/shared/src/god-mode.ts. */
export const GOD_ENTRY_KINDS = ['done', 'chose', 'parked', 'refused', 'sent_back', 'snapshot', 'changed', 'keeps_running', 'bought', 'sent'] as const;
export type GodEntryKind = (typeof GOD_ENTRY_KINDS)[number];
export const GOD_ANSWERS = ['allow', 'done', 'skip', 'text'] as const;
export type GodAnswer = (typeof GOD_ANSWERS)[number];
export const GOD_ENDINGS = ['done', 'window', 'person', 'kill_switch', 'app_closed', 'broken_seal'] as const;
export type GodEnding = (typeof GOD_ENDINGS)[number];

/** One line of a session's report. Its words come from bots, pages and commands: shown as text. */
export interface GodEntry {
  id: string;
  at: string;
  kind: GodEntryKind;
  threadId: string | null;
  itemPosition: number | null;
  text: string;
  why: string | null;
  parked: ParkedKind | null;
  about: string | null;
  hasPage: boolean;
  answer: GodAnswer | null;
  snapshotId: string | null;
}
export interface GodReportView {
  session: GodSession;
  goal: string | null;
  ended: GodEnding | null;
  items: JobItemView[];
  entries: GodEntry[];
  /** There is more than the report shows. */
  more: boolean;
}
export interface GodPast {
  id: string;
  goal: string | null;
  target: GodModeTarget;
  startedAt: string;
  ended: GodEnding | null;
  waiting: number;
}
/** What a put back did: files put back, files left because they are newer, and what could not be put back. */
export interface GodRestored {
  putBack: number;
  keptNewer: string[];
  notPutBack: string[];
}

function readEntry(raw: unknown): GodEntry | null {
  if (!isRecord(raw)) return null;
  const { id, at, kind, threadId, itemPosition, text, why, parked, about, hasPage, answer, snapshotId } = raw;
  if (!isRef(id) || !isTime(at) || !oneOf(GOD_ENTRY_KINDS, kind) || !refOrNull(threadId) || !refOrNull(snapshotId)) return null;
  if (!(itemPosition === null || isCount(itemPosition)) || !isText(text, 300) || !textOrNull(why, 300) || !textOrNull(about, 200)) return null;
  if (!(parked === null || oneOf(PARKED_KINDS, parked)) || typeof hasPage !== 'boolean' || !(answer === null || oneOf(GOD_ANSWERS, answer))) return null;
  return { id, at, kind, threadId, itemPosition, text, why, parked, about, hasPage, answer, snapshotId };
}

const readEnding = (v: unknown): v is GodEnding | null => v === null || oneOf(GOD_ENDINGS, v);

export function readGodReport(raw: unknown): GodReportView | null {
  if (!isRecord(raw)) return null;
  const session = readSession(raw.session);
  const items = readAll(raw.items, JOB_ITEMS_MAX, readItem);
  const entries = readAll(raw.entries, 2000, readEntry);
  if (!session || !items || !entries || !textOrNull(raw.goal, JOB_GOAL_MAX) || !readEnding(raw.ended) || typeof raw.more !== 'boolean') return null;
  return { session, goal: raw.goal, ended: raw.ended, items, entries, more: raw.more };
}

function readPast(raw: unknown): GodPast | null {
  if (!isRecord(raw)) return null;
  const target = readTarget(raw.target);
  const { id, goal, startedAt, ended, waiting } = raw;
  if (!isRef(id) || !target || !textOrNull(goal, JOB_GOAL_MAX) || !isTime(startedAt) || !readEnding(ended) || !isCount(waiting)) return null;
  return { id, goal, target, startedAt, ended, waiting };
}

const readPaths = (raw: unknown): string[] | null => readAll(raw, 200, (p) => (isText(p, 1024) ? p : null));

function readRestored(raw: unknown): GodRestored | null {
  if (!isRecord(raw) || !isCount(raw.putBack)) return null;
  const keptNewer = readPaths(raw.keptNewer);
  const notPutBack = readPaths(raw.notPutBack);
  return keptNewer && notPutBack ? { putBack: raw.putBack, keptNewer, notPutBack } : null;
}

const readFlag =
  <K extends string>(key: K) =>
  (raw: unknown): { is: boolean } | null => {
    const flag = isRecord(raw) ? raw[key] : null;
    return typeof flag === 'boolean' ? { is: flag } : null;
  };

async function call<C extends BridgeChannel, T>(bridge: MajarraBridge, channel: C, payload: BridgeRequests[C], read: (data: unknown) => T | null): Promise<GodResult<T>> {
  let answer: unknown;
  try {
    answer = await bridge.invoke(channel, payload);
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(answer) || typeof answer.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!answer.ok) {
    const code = isRecord(answer.error) && typeof answer.error.code === 'string' ? answer.error.code : 'BAD_RESPONSE';
    return { ok: false, code };
  }
  const value = read(answer.data);
  return value === null ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, value };
}

export const getGodMode = (bridge: MajarraBridge) => call(bridge, 'godMode.get', {}, readGodView);
export const enableGodMode = (bridge: MajarraBridge, request: BridgeRequests['godMode.enable']) => call(bridge, 'godMode.enable', request, readGodView);
export const stopGodMode = (bridge: MajarraBridge, id?: string) => call(bridge, 'godMode.stop', id === undefined ? {} : { id }, readGodView);
/** Carry on with a session the restart paused. */
export const confirmGodMode = (bridge: MajarraBridge, id: string) => call(bridge, 'godMode.confirm', { id }, readGodView);
/** One session's report; value null when it is gone. */
export const getGodReport = (bridge: MajarraBridge, id: string) =>
  call(bridge, 'godMode.report', { id }, (data): { report: GodReportView | null } | null => {
    if (data === null) return { report: null };
    const report = readGodReport(data);
    return report && { report };
  });
export const getGodHistory = (bridge: MajarraBridge, limit: number) =>
  call(bridge, 'godMode.history', { limit }, (data) => (isRecord(data) ? readAll(data.sessions, 50, readPast) : null));
/** Settles one parked step. `is` false: it was settled before. */
export const answerParked = (bridge: MajarraBridge, request: BridgeRequests['godMode.answer']) => call(bridge, 'godMode.answer', request, readFlag('answered'));
export const openParkedPage = (bridge: MajarraBridge, entryId: string) => call(bridge, 'godMode.openPage', { entryId }, readFlag('opened'));
export const putBack = (bridge: MajarraBridge, sessionId: string, snapshotId: string) => call(bridge, 'godMode.restore', { sessionId, snapshotId }, readRestored);

/** This PC has nothing that can encrypt what is saved. */
export const NO_STORE = 'SECRET_STORE_UNAVAILABLE';
/** Saves a value in the vault under a name. The value goes to main and nowhere else. */
export const saveSecret = (bridge: MajarraBridge, label: string, value: string) => call(bridge, 'secret.put', { label, value }, (data) => (isRecord(data) ? { is: true } : null));
/** What to say when the vault did not take a secret or could not be read: trying again helps only where there is a safe store. */
export const secretProblem = (code: string): MessageKey => (code === NO_STORE ? 'connErrNoVault' : 'godSecretFailed');
/** Saves it, and answers true or what to say. */
export async function keepSecret(bridge: MajarraBridge, label: string, value: string): Promise<true | MessageKey> {
  const r = await saveSecret(bridge, label, value);
  return r.ok || secretProblem(r.code);
}
/** The names in the vault. Main never sends a value. */
export const listSecrets = (bridge: MajarraBridge) =>
  call(bridge, 'secret.list', {}, (data) => (isRecord(data) && Array.isArray(data.labels) && data.labels.every((l) => typeof l === 'string' && SECRET_NAME.test(l)) ? (data.labels as string[]) : null));
export const deleteSecret = (bridge: MajarraBridge, label: string) => call(bridge, 'secret.delete', { label }, readFlag('deleted'));
export const hasSecret = (bridge: MajarraBridge, label: string) => call(bridge, 'secret.has', { label }, readFlag('exists'));
/** Same as SECRET_LABEL_PATTERN in @majarra/shared: what the vault takes as a name. */
export const SECRET_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/** Seconds left until the soonest session turns itself off, never below 0. */
export function secondsLeft(view: Pick<GodView, 'sessions'>, now: number): number {
  const ends = view.sessions.map((s) => Date.parse(s.endsAt));
  if (ends.length === 0) return 0;
  return Math.max(0, Math.ceil((Math.min(...ends) - now) / 1000));
}

/** 59:07, or 3:59:07 past an hour; digits as they are, the caller places them. */
export function clock(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}
