import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { GOD_ANSWERS, GOD_ENDINGS, GodEntry, GodModeCurrency, GodModeScope, GodModeTarget, ParkedKind } from '@majarra/shared';
import type { Redactor } from '../secrets/redact.js';
import { SecretStoreError, type SecretStore } from '../secrets/secret-store.js';

/**
 * God mode sessions that outlive the app, and the report of each (tables god_session and
 * god_entry, v59). A session row is sealed with an HMAC over every other column, so a row that
 * anything but this store changed is dropped instead of carried on. The key is in the vault.
 *
 * The seal shows a changed row, not an old one put back: copying an earlier sealed row over a
 * later one passes. The judge refuses a command that touches Majarra's own data for that reason.
 *
 * Text of an entry can come from a bot, a page or a command, so all of it is redacted before it
 * is written. One thing only follows from an entry: a parked step that the person allowed lets that
 * exact call through, once. So the `fingerprint` column holds an HMAC of the call's fingerprint with
 * the entry and its session. When the person allows it, half of that HMAC stays, to know the call by,
 * and the other half becomes the yes: an HMAC over the entry, the first half and the session it
 * counts in. When God mode is turned on again, a step that still waits, or was allowed and has not
 * run, moves to the new session. A yes that is right where it stands is made anew for the new one
 * while it is fresh; an older one is taken back, so the step waits again, known by the first half. A
 * purchase that was let through keeps its HMAC there until it is known how it ended.
 */

export type GodEnding = (typeof GOD_ENDINGS)[number];
export type GodAnswer = (typeof GOD_ANSWERS)[number];

export interface GodSession {
  readonly id: string;
  readonly scope: GodModeScope;
  readonly jobId: string | null;
  readonly target: GodModeTarget;
  readonly startedAt: string;
  readonly endsAt: string;
  /** The time a paused session had left. */
  readonly leftMs: number | null;
  readonly untilJobEnd: boolean;
  readonly cap: number;
  readonly currency: GodModeCurrency;
  readonly spent: number;
  readonly status: 'on' | 'paused' | 'ended';
  readonly ended: GodEnding | null;
  readonly endedAt: string | null;
  /** Written every minute while it is on, so a restart knows how long the app was away. */
  readonly heartbeatAt: string;
  readonly bootId: string;
  readonly appVersion: string;
}

/** A copy taken before a step: its id, what it holds and where it is kept. */
export interface GodSnapshotRef {
  readonly id: string;
  readonly of: 'folder' | 'file' | 'system';
  /** The folder or file that was copied. */
  readonly path: string;
  /** Where the copy is: a folder on this PC, or a file on the server. */
  readonly kept: string;
}

export interface NewGodEntry {
  readonly sessionId: string;
  readonly kind: GodEntry['kind'];
  readonly threadId: string | null;
  readonly itemPosition?: number;
  readonly text: string;
  readonly why?: string;
  /** Set for a parked entry and for no other. */
  readonly parked?: ParkedKind;
  readonly about?: string;
  readonly pageUrl?: string;
  /** The parked call, so the person's Allow once lets that exact call through; or a purchase that is under way. */
  readonly fingerprint?: string;
  readonly snapshot?: GodSnapshotRef;
}

/** An entry with what stays in main: the page's address, the answer's words, the copy's place. */
export interface StoredGodEntry extends GodEntry {
  readonly sessionId: string;
  readonly pageUrl: string | null;
  readonly answerText: string | null;
  readonly snapshot: GodSnapshotRef | null;
}

export interface GodStoreOptions {
  readonly db: DatabaseSync;
  /** From godSealKey. */
  readonly key: Uint8Array;
  readonly redactor: Redactor;
  readonly now?: () => Date;
  /** A session was dropped because its row was changed from outside. */
  readonly log?: (event: { readonly sessionId: string }) => void;
}

export const GOD_SEAL_LABEL = 'god-mode-seal';

/** The saved key, or null when it cannot be read any more: what it sealed is lost either way. */
function savedSealKey(vault: Pick<SecretStore, 'get'>): string | null {
  try {
    return vault.get(GOD_SEAL_LABEL);
  } catch (error) {
    if (error instanceof SecretStoreError && error.code === 'DECRYPT_FAILED') return null;
    throw error;
  }
}

/** The key that seals the sessions: made once and kept in the vault. Throws when the vault cannot be used. */
export async function godSealKey(vault: Pick<SecretStore, 'get' | 'put'>): Promise<Buffer> {
  const saved = savedSealKey(vault);
  if (saved !== null && /^[0-9a-f]{64}$/.test(saved)) return Buffer.from(saved, 'hex');
  const key = randomBytes(32);
  await vault.put(GOD_SEAL_LABEL, key.toString('hex'));
  return key;
}

const SESSION_COLUMNS = [
  'id',
  'scope_kind',
  'thread_id',
  'bot_id',
  'job_id',
  'target_kind',
  'machine_id',
  'started_at',
  'ends_at',
  'left_ms',
  'until_job_end',
  'cap',
  'currency',
  'spent',
  'status',
  'ended',
  'ended_at',
  'heartbeat_at',
  'boot_id',
  'app_version',
] as const;
type SessionRow = Record<(typeof SESSION_COLUMNS)[number], string | number | null>;

const SAVE_SESSION = `INSERT INTO god_session (${SESSION_COLUMNS.join(', ')}, seal)
  VALUES (${SESSION_COLUMNS.map(() => '?').join(', ')}, ?)
  ON CONFLICT(id) DO UPDATE SET ${[...SESSION_COLUMNS.slice(1), 'seal'].map((c) => `${c} = excluded.${c}`).join(', ')}`;

/** The other sessions of the chat or the bot of one session. */
const EARLIER = `SELECT e.id FROM god_session e JOIN god_session n ON n.scope_kind = e.scope_kind AND n.thread_id IS e.thread_id AND n.bot_id IS e.bot_id
  WHERE n.id = ? AND e.id <> n.id`;

function toRow(s: GodSession): SessionRow {
  return {
    id: s.id,
    scope_kind: s.scope.kind,
    thread_id: s.scope.kind === 'chat' ? s.scope.threadId : null,
    bot_id: s.scope.kind === 'bot' ? s.scope.botId : null,
    job_id: s.jobId,
    target_kind: s.target.kind,
    machine_id: s.target.kind === 'machine' ? s.target.machineId : null,
    started_at: s.startedAt,
    ends_at: s.endsAt,
    left_ms: s.leftMs,
    until_job_end: s.untilJobEnd ? 1 : 0,
    cap: s.cap,
    currency: s.currency,
    spent: s.spent,
    status: s.status,
    ended: s.ended,
    ended_at: s.endedAt,
    heartbeat_at: s.heartbeatAt,
    boot_id: s.bootId,
    app_version: s.appVersion,
  };
}

function toSession(r: SessionRow): GodSession {
  return {
    id: String(r.id),
    scope: r.scope_kind === 'chat' ? { kind: 'chat', threadId: String(r.thread_id) } : { kind: 'bot', botId: String(r.bot_id) },
    jobId: r.job_id as string | null,
    target: r.target_kind === 'machine' ? { kind: 'machine', machineId: String(r.machine_id) } : { kind: 'pc' },
    startedAt: String(r.started_at),
    endsAt: String(r.ends_at),
    leftMs: r.left_ms as number | null,
    untilJobEnd: r.until_job_end === 1,
    cap: Number(r.cap),
    currency: r.currency as GodModeCurrency,
    spent: Number(r.spent),
    status: r.status as GodSession['status'],
    ended: r.ended as GodEnding | null,
    endedAt: r.ended_at as string | null,
    heartbeatAt: String(r.heartbeat_at),
    bootId: String(r.boot_id),
    appVersion: String(r.app_version),
  };
}

interface EntryRow {
  id: string;
  session_id: string;
  at: string;
  kind: GodEntry['kind'];
  thread_id: string | null;
  item_position: number | null;
  text: string;
  why: string | null;
  parked: ParkedKind | null;
  about: string | null;
  page_url: string | null;
  fingerprint: string | null;
  answer: GodAnswer | null;
  answer_text: string | null;
  snapshot_json: string | null;
}

function toEntry(r: EntryRow): StoredGodEntry {
  const snapshot = r.snapshot_json === null ? null : (JSON.parse(r.snapshot_json) as GodSnapshotRef);
  return {
    id: r.id,
    sessionId: r.session_id,
    at: r.at,
    kind: r.kind,
    threadId: r.thread_id,
    itemPosition: r.item_position,
    text: r.text,
    why: r.why,
    parked: r.parked,
    about: r.about,
    hasPage: r.page_url !== null,
    answer: r.answer,
    snapshotId: snapshot?.id ?? null,
    pageUrl: r.page_url,
    answerText: r.answer_text,
    snapshot,
  };
}

export const NOT_KNOWN = 'It is not known whether this went through.';
const TEXT_MAX = 300;
const ABOUT_MAX = 200;
const ANSWER_MAX = 2000;
const PAGE_MAX = 2048;
/** Of each path in snapshot_json: its JSON stays under the column's 4000 even when every character is written as \u0000. */
const PATH_MAX = 300;
/** Half of an HMAC as it is written down: 128 bits. */
const HALF = 32;
/** What stands for a step whose yes was taken back: the half that is known of it, and nothing for the other. */
const takenBack = (step: string): string => step.slice(0, HALF).padEnd(2 * HALF, '0');

export class GodStore {
  readonly #db: DatabaseSync;
  readonly #key: Uint8Array;
  readonly #redactor: Redactor;
  readonly #now: () => Date;
  readonly #log: (event: { readonly sessionId: string }) => void;
  /** When each yes was given, since the app started. */
  readonly #yesAt = new Map<string, number>();

  constructor(options: GodStoreOptions) {
    this.#db = options.db;
    this.#key = options.key;
    this.#redactor = options.redactor;
    this.#now = options.now ?? (() => new Date());
    this.#log = options.log ?? (() => undefined);
  }

  /** Writes the session and seals it again; its entries stay. */
  save(session: GodSession): void {
    const row = toRow(session);
    this.#db.prepare(SAVE_SESSION).run(...SESSION_COLUMNS.map((c) => row[c]), this.#seal(row));
  }

  /** The sessions that are on or paused, oldest first. One whose seal does not fit is ended for good and logged. */
  open(): GodSession[] {
    const rows = this.#db.prepare("SELECT * FROM god_session WHERE status <> 'ended' ORDER BY started_at, rowid").all() as (SessionRow & { seal: string })[];
    const out: GodSession[] = [];
    for (const row of rows) {
      if (timingSafeEqual(Buffer.from(this.#seal(row)), Buffer.from(row.seal.padEnd(64).slice(0, 64)))) {
        out.push(toSession(row));
        continue;
      }
      this.save({ ...toSession(row), status: 'ended', ended: 'broken_seal', endedAt: this.#now().toISOString() });
      this.#log({ sessionId: String(row.id) });
    }
    return out;
  }

  /** One session, ended ones too, for its report. */
  get(id: string): GodSession | undefined {
    const row = this.#db.prepare('SELECT * FROM god_session WHERE id = ?').get(id) as SessionRow | undefined;
    return row === undefined ? undefined : toSession(row);
  }

  /** The latest sessions, newest first. */
  history(limit: number): GodSession[] {
    const rows = this.#db.prepare('SELECT * FROM god_session ORDER BY started_at DESC, rowid DESC LIMIT ?').all(limit) as SessionRow[];
    return rows.map(toSession);
  }

  add(entry: NewGodEntry): StoredGodEntry {
    const id = randomUUID();
    const snapshot = entry.snapshot && { ...entry.snapshot, path: this.#words(entry.snapshot.path, PATH_MAX), kept: this.#words(entry.snapshot.kept, PATH_MAX) };
    this.#db
      .prepare(
        `INSERT INTO god_entry (id, session_id, at, kind, thread_id, item_position, text, why, parked, about, page_url, fingerprint, snapshot_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        entry.sessionId,
        this.#now().toISOString(),
        entry.kind,
        entry.threadId,
        entry.itemPosition ?? null,
        this.#words(entry.text, TEXT_MAX),
        this.#words(entry.why, TEXT_MAX),
        entry.parked ?? null,
        this.#words(entry.about, ABOUT_MAX),
        this.#words(entry.pageUrl, PAGE_MAX),
        entry.fingerprint === undefined ? null : this.#mac([id, entry.sessionId, entry.fingerprint]),
        snapshot === undefined ? null : JSON.stringify(snapshot),
      );
    return this.entry(id) as StoredGodEntry;
  }

  /** The latest `limit` entries of a session, in the order they happened. */
  entries(sessionId: string, limit: number): StoredGodEntry[] {
    const rows = this.#db.prepare('SELECT * FROM god_entry WHERE session_id = ? ORDER BY at DESC, rowid DESC LIMIT ?').all(sessionId, limit) as unknown as EntryRow[];
    return rows.reverse().map(toEntry);
  }

  entry(id: string): StoredGodEntry | undefined {
    const row = this.#db.prepare('SELECT * FROM god_entry WHERE id = ?').get(id) as EntryRow | undefined;
    return row === undefined ? undefined : toEntry(row);
  }

  /** The parked steps that still wait for the person. */
  pending(sessionId: string): StoredGodEntry[] {
    const rows = this.#db
      .prepare('SELECT * FROM god_entry WHERE session_id = ? AND parked IS NOT NULL AND answer IS NULL ORDER BY at, rowid')
      .all(sessionId) as unknown as EntryRow[];
    return rows.map(toEntry);
  }

  /**
   * The steps that still wait in earlier sessions of the same chat or bot, or were allowed there and
   * have not run, now in this one. `fresh`: a yes given in that session still counts; any other step waits
   * again. `yesAt`: when it was given, when that was since the app started.
   */
  carryWaiting(sessionId: string, fresh: (from: GodSession, yesAt: number | undefined) => boolean): void {
    this.#db
      .prepare(`UPDATE god_entry SET session_id = ? WHERE parked IS NOT NULL AND answer IS NULL AND session_id IN (${EARLIER})`)
      .run(sessionId, sessionId);
    const allowed = this.#db
      .prepare(`SELECT id, session_id, fingerprint FROM god_entry WHERE parked IS NOT NULL AND answer = 'allow' AND fingerprint IS NOT NULL AND session_id IN (${EARLIER})`)
      .all(sessionId) as { id: string; session_id: string; fingerprint: string }[];
    for (const { id, session_id, fingerprint } of allowed) {
      const step = fingerprint.slice(0, HALF);
      if (fingerprint !== this.#yes(id, session_id, step)) continue;
      const from = this.get(session_id);
      if (from !== undefined && fresh(from, this.#yesAt.get(id))) this.#db.prepare('UPDATE god_entry SET session_id = ?, fingerprint = ? WHERE id = ?').run(sessionId, this.#yes(id, sessionId, step), id);
      else this.#db.prepare('UPDATE god_entry SET session_id = ?, fingerprint = ?, answer = NULL, answer_text = NULL WHERE id = ?').run(sessionId, takenBack(step), id);
    }
  }

  /** Takes back every yes of a session that was not used, unless `fresh`: those steps wait again. */
  takeBackYes(sessionId: string, fresh: (yesAt: number | undefined) => boolean): void {
    const allowed = this.#db.prepare("SELECT id, fingerprint FROM god_entry WHERE session_id = ? AND parked IS NOT NULL AND answer = 'allow' AND fingerprint IS NOT NULL").all(sessionId) as { id: string; fingerprint: string }[];
    for (const { id, fingerprint } of allowed) {
      if (!fresh(this.#yesAt.get(id))) this.#db.prepare('UPDATE god_entry SET fingerprint = ?, answer = NULL, answer_text = NULL WHERE id = ?').run(takenBack(fingerprint), id);
    }
  }

  /** False when there is no such parked step or it was answered before. */
  answer(entryId: string, answer: GodAnswer, text?: string): boolean {
    const parked = this.#db.prepare('SELECT session_id, fingerprint FROM god_entry WHERE id = ?').get(entryId) as Pick<EntryRow, 'session_id' | 'fingerprint'> | undefined;
    const waiting = parked?.fingerprint ?? null;
    const done = this.#db
      .prepare('UPDATE god_entry SET answer = ?, answer_text = ?, fingerprint = ? WHERE id = ? AND parked IS NOT NULL AND answer IS NULL')
      .run(answer, this.#words(text, ANSWER_MAX), answer === 'allow' && waiting !== null && parked !== undefined ? this.#yes(entryId, parked.session_id, waiting.slice(0, HALF)) : waiting, entryId);
    if (Number(done.changes) > 0 && answer === 'allow') this.#yesAt.set(entryId, this.#now().getTime());
    return Number(done.changes) > 0;
  }

  /** True when the person allowed this call in this session and it did not run since. */
  isAllowed(sessionId: string, fingerprint: string): boolean {
    return this.#allowed(sessionId, fingerprint) !== undefined;
  }

  /** As isAllowed, and uses it up. */
  takeAllowed(sessionId: string, fingerprint: string): boolean {
    const id = this.#allowed(sessionId, fingerprint);
    if (id === undefined) return false;
    this.#db.prepare('UPDATE god_entry SET fingerprint = NULL WHERE id = ?').run(id);
    return true;
  }

  /** The answer of the latest entry that parked this very call, and null while it still waits; undefined when none did. */
  parkedBefore(sessionId: string, fingerprint: string): GodAnswer | null | undefined {
    const rows = this.#db
      .prepare('SELECT id, fingerprint, answer FROM god_entry WHERE session_id = ? AND parked IS NOT NULL AND fingerprint IS NOT NULL ORDER BY at DESC, rowid DESC')
      .all(sessionId) as Pick<EntryRow, 'id' | 'fingerprint' | 'answer'>[];
    const made = this.#madeIn(sessionId);
    // One whose yes was taken back is known by the half that was kept.
    return rows.find((r) =>
      made().some((session) => {
        const step = this.#mac([r.id, session, fingerprint]);
        return r.fingerprint === step || r.fingerprint === takenBack(step);
      }),
    )?.answer;
  }

  /** True while it is not known how this very purchase ended. `but`: entries that are not looked at. */
  isBuying(sessionId: string, fingerprint: string, but: ReadonlySet<string> = new Set()): boolean {
    const rows = this.#db
      .prepare("SELECT id, fingerprint FROM god_entry WHERE session_id = ? AND kind = 'bought' AND fingerprint IS NOT NULL")
      .all(sessionId) as Pick<EntryRow, 'id' | 'fingerprint'>[];
    return rows.some((r) => !but.has(r.id) && r.fingerprint === this.#mac([r.id, sessionId, fingerprint]));
  }

  /** The purchase went through. */
  bought(entryId: string): void {
    this.#db.prepare("UPDATE god_entry SET fingerprint = NULL WHERE id = ? AND kind = 'bought'").run(entryId);
  }

  /**
   * Nobody can tell any more how these purchases ended: the ones under way, or the one named. Each
   * is returned once, and stays marked so that it is not made again.
   */
  loseSight(sessionId: string, entryId?: string): StoredGodEntry[] {
    const rows = this.#db
      .prepare(
        `UPDATE god_entry SET why = ? WHERE session_id = ? AND kind = 'bought' AND fingerprint IS NOT NULL AND why IS NULL AND (? IS NULL OR id = ?)
         RETURNING *`,
      )
      .all(NOT_KNOWN, sessionId, entryId ?? null, entryId ?? null) as unknown as EntryRow[];
    return rows.map(toEntry);
  }

  #allowed(sessionId: string, fingerprint: string): string | undefined {
    const rows = this.#db
      .prepare("SELECT id, fingerprint FROM god_entry WHERE session_id = ? AND answer = 'allow' AND fingerprint IS NOT NULL")
      .all(sessionId) as Pick<EntryRow, 'id' | 'fingerprint'>[];
    const made = this.#madeIn(sessionId);
    return rows.find(
      (r) =>
        made().some((session) => {
          const step = this.#mac([r.id, session, fingerprint]);
          // Or a yes from before it could move to another session.
          return r.fingerprint === this.#yes(r.id, sessionId, step.slice(0, HALF)) || r.fingerprint === this.#mac(['allow', sessionId, step]);
        }) || r.fingerprint === this.#mac(['allow', this.#mac([r.id, sessionId, fingerprint])]),
    )?.id;
  }

  /** The yes to a step in one session: what the step is known by, and the seal of the yes. */
  #yes(entryId: string, sessionId: string, step: string): string {
    return `${step}${this.#mac(['yes', entryId, sessionId, step]).slice(0, HALF)}`;
  }

  /** The sessions a step of this one can have been made in: itself, and the earlier ones of its chat or bot. */
  #madeIn(sessionId: string): () => readonly string[] {
    let all: string[] | undefined;
    return () => (all ??= [sessionId, ...(this.#db.prepare(EARLIER).all(sessionId) as { id: string }[]).map(({ id }) => id)]);
  }

  /** Masked first and cut after, so a cut never leaves half a secret that no longer looks like one. */
  #words(text: string, max: number): string;
  #words(text: string | undefined, max: number): string | null;
  #words(text: string | undefined, max: number): string | null {
    return text === undefined ? null : this.#redactor.text(text).slice(0, max);
  }

  #seal(row: SessionRow): string {
    return this.#mac(SESSION_COLUMNS.map((c) => row[c]));
  }

  #mac(parts: readonly (string | number | null)[]): string {
    return createHmac('sha256', this.#key).update(JSON.stringify(parts)).digest('hex');
  }
}
