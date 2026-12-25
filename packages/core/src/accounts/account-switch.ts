import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { ACCOUNT_SWITCHES_MAX, accountCompany, personWords, replyText, type AccountKind, type AccountSwitch, type AccountSwitchAsk } from '@majarra/shared';
import { checkEngineUse } from '../engines/engine-policy.js';
import { JobStore } from '../jobs/job-store.js';
import { patternRedactor, type Redactor } from '../secrets/redact.js';
import { TEAM_ENGINE_ID } from '../team/team-rows.js';
import { AccountStore, type AccountRecord } from './account-store.js';
import { buildHandover, type HandoverGit, type HandoverInput } from './handover.js';

/**
 * Accounts and handover (owner, 2026-12-17): which account a chat's turn runs on, and the switch
 * when that account reaches its limit. The orchestrator asks `pick` before a run and tells
 * `runEnded` after it; a switch happens only between runs, so the step that was running finishes.
 *
 * A switch never raises access: it changes only the engine (and its profile) a turn runs on. The
 * bot, its approval level, budget and the room or routine caps stay the run's own; an unattended
 * run never moves to an engine that may not run unattended; a chat whose model the person picked
 * only moves between accounts of the same engine. Same-company rotation (a second plan of the
 * same company after the first is full) is off unless the person turns it on.
 */

/** What the orchestrator asks before a run. */
export interface AccountPickInput {
  readonly threadId: string;
  readonly botId: string | null;
  /** The engine the run is set to run on (the bot's, or a backup's when its plan is full). */
  readonly engine: string;
  readonly unattended: boolean;
  /** The person picked the chat's model: only accounts on the same engine. */
  readonly pinned: boolean;
}

export interface AccountPick {
  readonly accountId: string;
  readonly engine: string;
  /** The account's own config folder (a second plan of the same CLI); absent: the CLI's normal sign-in. */
  readonly profileDir?: string;
  /** A handover waiting for this chat's next turn (it just switched): sent ahead of the prompt. */
  readonly handover?: string;
}

/** The orchestrator's view of accounts. Every call is safe; a failure leaves the run as configured. */
export interface AccountRouting {
  pick(input: AccountPickInput): AccountPick | null;
  /** The run started on the pick: its handover was sent. */
  started(threadId: string, accountId: string): void;
  runEnded(input: { readonly threadId: string; readonly runId: string; readonly botId: string | null; readonly accountId: string | null; readonly unattended: boolean }): void;
}

export interface AccountSwitcherOptions {
  readonly db: DatabaseSync;
  readonly accounts: AccountStore;
  /** The account's own config folder, made by main. */
  readonly profileDir: (accountId: string) => string;
  /** Where the chat's HANDOVER.md goes; returns the path written, or null. Never throws past here. */
  readonly writeHandover?: (threadId: string, text: string) => string | null;
  /** The chat folder's git state (branch, last commit, changed files), or null without git. */
  readonly git?: (threadId: string) => HandoverGit | null;
  /** A short summary of the chat asked of a model, when the old account still has room. */
  readonly summarize?: (input: { readonly threadId: string; readonly handover: string }) => Promise<string | null>;
  readonly redactor?: Redactor;
  /** A switch happened (or waits for a yes): main tells the window. */
  readonly onChange?: (threadId: string) => void;
  readonly now?: () => number;
  readonly newId?: () => string;
}

interface ThreadState {
  account_id: string | null;
  pending_handover: string | null;
  ask_from: string | null;
  ask_to: string | null;
  ask_percent: number | null;
  ask_declined: number;
}

const ROUND = (n: number): number => Math.max(0, Math.min(100, Math.round(n)));

export class AccountSwitcher implements AccountRouting {
  readonly #db: DatabaseSync;
  readonly #accounts: AccountStore;
  readonly #o: AccountSwitcherOptions;
  readonly #now: () => number;
  readonly #newId: () => string;
  readonly #redactor: Redactor;
  readonly #jobs: JobStore;

  constructor(options: AccountSwitcherOptions) {
    this.#db = options.db;
    this.#accounts = options.accounts;
    this.#o = options;
    this.#now = options.now ?? (() => Date.now());
    this.#newId = options.newId ?? (() => randomUUID());
    this.#redactor = options.redactor ?? patternRedactor;
    this.#jobs = new JobStore(options.db);
  }

  /** A chat whose team is on keeps its account for later: each role's chat has one of its own. */
  pick(input: AccountPickInput): AccountPick | null {
    if (input.engine === TEAM_ENGINE_ID) return null;
    try {
      return this.#pick(input);
    } catch {
      return null;
    }
  }

  started(threadId: string, accountId: string): void {
    try {
      this.#db
        .prepare('UPDATE thread_account SET pending_handover = NULL, updated_at = ? WHERE thread_id = ? AND account_id = ?')
        .run(this.#stamp(), threadId, accountId);
    } catch {
      // Sent once more next turn at worst.
    }
  }

  runEnded(input: { readonly threadId: string; readonly runId: string; readonly botId: string | null; readonly accountId: string | null; readonly unattended: boolean }): void {
    try {
      this.#runEnded(input);
    } catch {
      // Switching must never affect the reply.
    }
  }

  /** The chat's account, its switches (newest first) and a switch waiting for a yes. */
  chat(threadId: string): { account: { label: string; kind: AccountKind } | null; switches: AccountSwitch[]; ask: AccountSwitchAsk | null } {
    const state = this.#state(threadId);
    const current = state?.account_id ? this.#accounts.get(state.account_id) : null;
    const switches = (
      this.#db
        .prepare(
          `SELECT id, from_label, to_label, percent, handover_path, created_at FROM account_switch
           WHERE thread_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?`,
        )
        .all(threadId, ACCOUNT_SWITCHES_MAX) as {
        id: string;
        from_label: string;
        to_label: string;
        percent: number;
        handover_path: string | null;
        created_at: string;
      }[]
    ).map((r) => ({
      switchId: r.id,
      fromLabel: r.from_label,
      toLabel: r.to_label,
      percent: r.percent,
      handover: r.handover_path !== null,
      at: r.created_at,
    }));
    const ask =
      state && state.ask_from !== null && state.ask_to !== null
        ? { fromLabel: this.#label(state.ask_from), toLabel: this.#label(state.ask_to), percent: ROUND(state.ask_percent ?? 0) }
        : null;
    return { account: current ? { label: current.label, kind: current.kind } : null, switches, ask };
  }

  /** The newest HANDOVER.md written for the chat, or null. */
  handoverPath(threadId: string): string | null {
    const row = this.#db
      .prepare(
        'SELECT handover_path FROM account_switch WHERE thread_id = ? AND handover_path IS NOT NULL ORDER BY created_at DESC, rowid DESC LIMIT 1',
      )
      .get(threadId) as { handover_path: string } | undefined;
    return row?.handover_path ?? null;
  }

  /** The person's answer to a waiting switch. Yes: switch now. No: stay until the account is full. */
  answer(threadId: string, switchNow: boolean): boolean {
    const state = this.#state(threadId);
    if (!state || state.ask_from === null || state.ask_to === null) return false;
    this.#clearAsk(threadId);
    if (!switchNow) {
      this.#db.prepare('UPDATE thread_account SET ask_declined = 1 WHERE thread_id = ?').run(threadId);
      this.#changed(threadId);
      return false;
    }
    const from = this.#accounts.get(state.ask_from);
    const to = this.#accounts.get(state.ask_to);
    if (!from || !to) return false;
    this.#switch(threadId, from, to, ROUND(state.ask_percent ?? 0));
    return true;
  }

  #pick(input: AccountPickInput): AccountPick | null {
    const { accounts } = this.#accounts.ordered(input.botId);
    if (accounts.length === 0) return null;
    const usable = (a: AccountRecord): boolean =>
      !a.needsSignIn &&
      checkEngineUse(a.engine, { unattended: input.unattended }) === null &&
      (!input.pinned || a.engine === input.engine);
    const state = this.#state(input.threadId);
    let current = state?.account_id ? accounts.find((a) => a.id === state.account_id) : undefined;
    if (current !== undefined && !usable(current)) current = undefined;
    if (current === undefined) {
      // The chat starts on the first account of its bot's own engine that may take it.
      current = accounts.find((a) => a.engine === input.engine && usable(a) && !this.#barred(a, accounts));
      if (current === undefined) return null;
      this.#setAccount(input.threadId, current.id);
      // Already full (another chat used it up): carry on on the next one, with no summary.
      if (this.#accounts.atLimit(current)) {
        const next = this.#next(current, accounts, usable);
        if (next !== undefined) {
          this.#switch(input.threadId, current, next, ROUND(this.#accounts.usage(current).share ?? 100), { summary: false });
          current = next;
        }
      }
    }
    const fresh = this.#state(input.threadId);
    const handover = fresh?.account_id === current.id ? (fresh.pending_handover ?? undefined) : undefined;
    return {
      accountId: current.id,
      engine: current.engine,
      ...(current.ownProfile && { profileDir: this.#o.profileDir(current.id) }),
      ...(handover !== undefined && { handover }),
    };
  }

  #runEnded(input: { threadId: string; runId: string; botId: string | null; accountId: string | null; unattended: boolean }): void {
    if (input.accountId === null) return;
    const account = this.#accounts.get(input.accountId);
    if (!account) return;
    const run = this.#db.prepare('SELECT status, error_code FROM run WHERE id = ?').get(input.runId) as
      | { status: string; error_code: string | null }
      | undefined;
    const code = run?.error_code ?? null;
    if (code === 'AUTH_REQUIRED') this.#accounts.setNeedsSignIn(account.id, true);
    else if (run?.status === 'done' && account.needsSignIn) this.#accounts.setNeedsSignIn(account.id, false);
    // A profile's limit hit is its own (the CLI's normal sign-in is P3-B12's plan state).
    if (code === 'RATE_LIMITED' && account.ownProfile) this.#accounts.record(account.id, { usedPercent: 100, windowMins: null, resetsAt: null, limited: true });
    const usage = this.#accounts.usage(account);
    const forced = code === 'RATE_LIMITED' || code === 'AUTH_REQUIRED';
    const full = usage.share !== null && usage.share >= account.limitPercent;
    if (!forced && !full) return;
    const state = this.#state(input.threadId);
    if (state?.account_id !== account.id) return;
    const { accounts } = this.#accounts.ordered(input.botId);
    const fresh = this.#accounts.get(account.id) ?? account;
    const usable = (a: AccountRecord): boolean => !a.needsSignIn && checkEngineUse(a.engine, { unattended: input.unattended }) === null;
    const next = this.#next(fresh, accounts, usable);
    if (next === undefined) return;
    const percent = ROUND(code === 'RATE_LIMITED' ? 100 : (usage.share ?? 100));
    if (this.#accounts.settings().askBeforeSwitch) {
      // "Not now" holds until the account is full or refuses a turn.
      if (state.ask_declined === 1 && !forced && (usage.share ?? 0) < 100) return;
      this.#db
        .prepare('UPDATE thread_account SET ask_from = ?, ask_to = ?, ask_percent = ?, updated_at = ? WHERE thread_id = ?')
        .run(account.id, next.id, percent, this.#stamp(), input.threadId);
      this.#changed(input.threadId);
      return;
    }
    this.#switch(input.threadId, account, next, percent);
  }

  /** The next account after `from` in order (then from the top) that may take the chat and has room. */
  #next(from: AccountRecord, accounts: readonly AccountRecord[], usable: (a: AccountRecord) => boolean): AccountRecord | undefined {
    const at = accounts.findIndex((a) => a.id === from.id);
    const rotated = at < 0 ? accounts : [...accounts.slice(at + 1), ...accounts.slice(0, at)];
    return rotated.find((a) => a.id !== from.id && usable(a) && !this.#accounts.atLimit(a) && !this.#barred(a, accounts));
  }

  /**
   * Same-company rotation is off: a plan of a company whose other plan is at its limit is not used,
   * so a full plan is never carried on by a second plan of the same company.
   */
  #barred(candidate: AccountRecord, accounts: readonly AccountRecord[]): boolean {
    if (!AccountStore.isPlan(candidate) || this.#accounts.settings().sameCompany) return false;
    const company = accountCompany(candidate.kind, candidate.engine);
    return accounts.some(
      (a) => a.id !== candidate.id && AccountStore.isPlan(a) && accountCompany(a.kind, a.engine) === company && this.#accounts.atLimit(a),
    );
  }

  #switch(threadId: string, from: AccountRecord, to: AccountRecord, percent: number, options: { summary?: boolean } = {}): void {
    const at = this.#stamp();
    const base = this.#handoverInput(threadId, from, to, percent, at);
    const text = buildHandover(base, this.#redactor);
    const path = this.#write(threadId, text);
    const switchId = this.#newId();
    this.#db
      .prepare(
        `INSERT INTO account_switch (id, thread_id, from_account, to_account, from_label, to_label, percent, handover_path, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(switchId, threadId, from.id, to.id, from.label, to.label, percent, path, at);
    this.#db
      .prepare(
        `INSERT INTO thread_account (thread_id, account_id, pending_handover, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(thread_id) DO UPDATE SET account_id = excluded.account_id, pending_handover = excluded.pending_handover,
           ask_from = NULL, ask_to = NULL, ask_percent = NULL, ask_declined = 0, updated_at = excluded.updated_at`,
      )
      .run(threadId, to.id, text, at);
    this.#changed(threadId);
    // The old account still has room: ask a model for a short summary and add it, if the next turn
    // has not started yet (it then reads the handover as first written).
    if (options.summary !== false && percent < 100 && this.#o.summarize !== undefined) void this.#addSummary(threadId, switchId, to.id, base);
  }

  async #addSummary(threadId: string, switchId: string, toId: string, base: HandoverInput): Promise<void> {
    try {
      const first = buildHandover(base, this.#redactor);
      const summary = await this.#o.summarize?.({ threadId, handover: first });
      if (!summary || !summary.trim()) return;
      const text = buildHandover({ ...base, botSummary: summary }, this.#redactor);
      const path = this.#write(threadId, text);
      if (path !== null) this.#db.prepare('UPDATE account_switch SET handover_path = ? WHERE id = ?').run(path, switchId);
      this.#db
        .prepare('UPDATE thread_account SET pending_handover = ? WHERE thread_id = ? AND account_id = ? AND pending_handover IS NOT NULL')
        .run(text, threadId, toId);
    } catch {
      // The handover from Majarra's records stands.
    }
  }

  #handoverInput(threadId: string, from: AccountRecord, to: AccountRecord, percent: number, at: string): HandoverInput {
    const job = this.#jobs.latestFor(threadId);
    const firstAsk = this.#db
      .prepare("SELECT text FROM message WHERE thread_id = ? AND role = 'user' AND text != '' ORDER BY created_at, rowid LIMIT 1")
      .get(threadId) as { text: string } | undefined;
    const lastAsk = this.#db
      .prepare("SELECT text FROM message WHERE thread_id = ? AND role = 'user' AND text != '' ORDER BY created_at DESC, rowid DESC LIMIT 1")
      .get(threadId) as { text: string } | undefined;
    const lastReply = this.#db
      .prepare("SELECT text FROM message WHERE thread_id = ? AND role = 'assistant' AND text != '' ORDER BY created_at DESC, rowid DESC LIMIT 1")
      .get(threadId) as { text: string } | undefined;
    const summary = this.#db
      .prepare("SELECT summary FROM thread_summary WHERE thread_id = ? AND scope_key = ''")
      .get(threadId) as { summary: string } | undefined;
    const reply = replyText(lastReply?.text ?? '').trim();
    const first = personWords(firstAsk?.text ?? '');
    const last = personWords(lastAsk?.text ?? '');
    const openQuestion = job?.block?.question ?? (/[?؟]\s*$/.test(reply) ? reply.slice(-800) : null);
    let git: HandoverGit | null;
    try {
      git = this.#o.git?.(threadId) ?? null;
    } catch {
      git = null;
    }
    return {
      fromLabel: from.label,
      toLabel: to.label,
      percent,
      at,
      goal: job?.goal ?? first,
      checklist: (job?.items ?? []).map((i) => ({ title: i.title, done: i.status === 'done' })),
      summary: summary?.summary ?? null,
      lastAsk: last !== (job?.goal ?? first) ? last : null,
      lastReply: reply === '' ? null : reply,
      openQuestion,
      git,
    };
  }

  #write(threadId: string, text: string): string | null {
    try {
      return this.#o.writeHandover?.(threadId, text) ?? null;
    } catch {
      return null;
    }
  }

  #changed(threadId: string): void {
    try {
      this.#o.onChange?.(threadId);
    } catch {
      // The window reads it again on its own.
    }
  }

  #label(accountId: string): string {
    return this.#accounts.get(accountId)?.label ?? '—';
  }

  #state(threadId: string): ThreadState | undefined {
    return this.#db
      .prepare('SELECT account_id, pending_handover, ask_from, ask_to, ask_percent, ask_declined FROM thread_account WHERE thread_id = ?')
      .get(threadId) as ThreadState | undefined;
  }

  #setAccount(threadId: string, accountId: string): void {
    this.#db
      .prepare(
        `INSERT INTO thread_account (thread_id, account_id, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(thread_id) DO UPDATE SET account_id = excluded.account_id, pending_handover = NULL, ask_declined = 0, updated_at = excluded.updated_at`,
      )
      .run(threadId, accountId, this.#stamp());
  }

  #clearAsk(threadId: string): void {
    this.#db
      .prepare('UPDATE thread_account SET ask_from = NULL, ask_to = NULL, ask_percent = NULL, updated_at = ? WHERE thread_id = ?')
      .run(this.#stamp(), threadId);
  }

  #stamp(): string {
    return new Date(this.#now()).toISOString();
  }
}
