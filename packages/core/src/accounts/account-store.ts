import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  ACCOUNT_LIMIT_DEFAULT,
  ACCOUNTS_MAX,
  PLAN_KINDS,
  accountCompany,
  accountEngineValid,
  type AccountKind,
  type AccountSettings,
  type AccountUsage,
  type AccountView,
} from '@majarra/shared';
import type { PlanReading } from '../engines/plan-headroom.js';

/**
 * Accounts and handover (owner, 2026-12-17): the person's AI accounts, their order (global or per
 * bot), limits and usage. A row is the person's own name for an account and its settings, never an
 * e-mail, a key or a token. Usage comes from what each tool reports (a profile's own readings, or
 * P3-B12's plan state for the CLI's normal sign-in), else this month's spend against a USD cap,
 * else this month's tokens against a token cap, all from Majarra's own run records.
 */

export interface AccountRecord {
  readonly id: string;
  readonly kind: AccountKind;
  readonly engine: string;
  readonly label: string;
  readonly planName: string | null;
  readonly limitPercent: number;
  readonly capUsd: number | null;
  readonly capTokens: number | null;
  readonly ownProfile: boolean;
  readonly needsSignIn: boolean;
  readonly position: number;
}

export type AccountStoreErrorCode = 'ACCOUNT_NOT_FOUND' | 'ACCOUNTS_LIMIT' | 'ACCOUNT_INVALID';

export class AccountStoreError extends Error {
  override readonly name = 'AccountStoreError';
  constructor(readonly code: AccountStoreErrorCode) {
    super(code);
  }
}

/** A tool's plan state for an account on the CLI's normal sign-in (PlanHeadroom.state). */
export interface PlanStateReader {
  (engine: string): { readonly usedPercent: number | null; readonly resetsAt: number | null; readonly full: boolean } | null;
}

export interface AccountStoreOptions {
  readonly now?: () => number;
  readonly newId?: () => string;
  /** P3-B12 plan state, for accounts that use the CLI's normal sign-in (no own profile). */
  readonly planState?: PlanStateReader;
}

interface Row {
  id: string;
  kind: AccountKind;
  engine: string;
  label: string;
  plan_name: string | null;
  limit_percent: number;
  cap_usd: number | null;
  cap_tokens: number | null;
  own_profile: number;
  needs_sign_in: number;
  position: number;
}

const SETTING_ASK = 'accounts.ask_before_switch';
const SETTING_SAME = 'accounts.same_company';

const toRecord = (r: Row): AccountRecord => ({
  id: r.id,
  kind: r.kind,
  engine: r.engine,
  label: r.label,
  planName: r.plan_name,
  limitPercent: r.limit_percent,
  capUsd: r.cap_usd,
  capTokens: r.cap_tokens,
  ownProfile: r.own_profile === 1,
  needsSignIn: r.needs_sign_in === 1,
  position: r.position,
});

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export class AccountStore {
  readonly #db: DatabaseSync;
  readonly #now: () => number;
  readonly #newId: () => string;
  readonly #planState: PlanStateReader | undefined;

  constructor(db: DatabaseSync, options: AccountStoreOptions = {}) {
    this.#db = db;
    this.#now = options.now ?? (() => Date.now());
    this.#newId = options.newId ?? (() => randomUUID());
    this.#planState = options.planState;
  }

  #stamp(): string {
    return new Date(this.#now()).toISOString();
  }

  /** Every account in the global order. */
  all(): AccountRecord[] {
    return (this.#db.prepare('SELECT * FROM account ORDER BY position, rowid').all() as unknown as Row[]).map(toRecord);
  }

  get(id: string): AccountRecord | null {
    const row = this.#db.prepare('SELECT * FROM account WHERE id = ?').get(id) as Row | undefined;
    return row ? toRecord(row) : null;
  }

  /**
   * Accounts in the order a bot uses them: its own order when it has one (accounts added since go
   * after, in the global order), else the global order.
   */
  ordered(botId?: string | null): { readonly accounts: AccountRecord[]; readonly ownOrder: boolean } {
    const all = this.all();
    if (botId === undefined || botId === null) return { accounts: all, ownOrder: false };
    const own = this.#db
      .prepare('SELECT account_id FROM account_order WHERE scope = ? ORDER BY position')
      .all(botId) as { account_id: string }[];
    if (own.length === 0) return { accounts: all, ownOrder: false };
    const byId = new Map(all.map((a) => [a.id, a]));
    const out: AccountRecord[] = [];
    for (const { account_id } of own) {
      const a = byId.get(account_id);
      if (a) {
        out.push(a);
        byId.delete(account_id);
      }
    }
    out.push(...byId.values());
    return { accounts: out, ownOrder: true };
  }

  add(input: {
    readonly kind: AccountKind;
    readonly engine: string;
    readonly label: string;
    readonly planName?: string | null;
    readonly ownProfile?: boolean;
  }): AccountRecord {
    if (!accountEngineValid(input.kind, input.engine)) throw new AccountStoreError('ACCOUNT_INVALID');
    const count = (this.#db.prepare('SELECT COUNT(*) AS n FROM account').get() as { n: number }).n;
    if (count >= ACCOUNTS_MAX) throw new AccountStoreError('ACCOUNTS_LIMIT');
    const position = (this.#db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM account').get() as { p: number }).p;
    const id = this.#newId();
    this.#db
      .prepare(
        `INSERT INTO account (id, kind, engine, label, plan_name, limit_percent, own_profile, position, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.kind, input.engine, input.label, input.planName ?? null, ACCOUNT_LIMIT_DEFAULT, input.ownProfile === true ? 1 : 0, position, this.#stamp());
    return this.#must(id);
  }

  update(
    id: string,
    patch: {
      readonly label?: string;
      readonly planName?: string | null;
      readonly limitPercent?: number;
      readonly capUsd?: number | null;
      readonly capTokens?: number | null;
    },
  ): AccountRecord {
    const current = this.#must(id);
    this.#db
      .prepare('UPDATE account SET label = ?, plan_name = ?, limit_percent = ?, cap_usd = ?, cap_tokens = ? WHERE id = ?')
      .run(
        patch.label ?? current.label,
        patch.planName !== undefined ? patch.planName : current.planName,
        patch.limitPercent ?? current.limitPercent,
        patch.capUsd !== undefined ? patch.capUsd : current.capUsd,
        patch.capTokens !== undefined ? patch.capTokens : current.capTokens,
        id,
      );
    return this.#must(id);
  }

  remove(id: string): boolean {
    const r = this.#db.prepare('DELETE FROM account WHERE id = ?').run(id);
    // A chat on it picks again at its next turn; its switches keep their labels.
    this.#db.prepare('UPDATE thread_account SET account_id = NULL, pending_handover = NULL WHERE account_id = ?').run(id);
    return Number(r.changes) > 0;
  }

  /** The order to use. Every id must be a known account, once each; with a bot, its own order ([] clears it). */
  reorder(ids: readonly string[], botId?: string | null): void {
    const known = new Set(this.all().map((a) => a.id));
    if (new Set(ids).size !== ids.length || ids.some((i) => !known.has(i))) throw new AccountStoreError('ACCOUNT_INVALID');
    if (botId === undefined || botId === null) {
      if (ids.length !== known.size) throw new AccountStoreError('ACCOUNT_INVALID');
      const set = this.#db.prepare('UPDATE account SET position = ? WHERE id = ?');
      ids.forEach((accountId, i) => set.run(i, accountId));
      return;
    }
    this.#db.prepare('DELETE FROM account_order WHERE scope = ?').run(botId);
    const put = this.#db.prepare('INSERT INTO account_order (scope, account_id, position) VALUES (?, ?, ?)');
    ids.forEach((accountId, i) => put.run(botId, accountId, i));
  }

  settings(): AccountSettings {
    return { askBeforeSwitch: this.#flag(SETTING_ASK), sameCompany: this.#flag(SETTING_SAME) };
  }

  setSettings(patch: Partial<AccountSettings>): AccountSettings {
    if (patch.askBeforeSwitch !== undefined) this.#setFlag(SETTING_ASK, patch.askBeforeSwitch);
    if (patch.sameCompany !== undefined) this.#setFlag(SETTING_SAME, patch.sameCompany);
    return this.settings();
  }

  /** What a profile's tool said about its plan window. Only these fields are kept. */
  record(accountId: string, reading: PlanReading): void {
    if (this.get(accountId) === null) return;
    const used = finite(reading.usedPercent) ? Math.min(1000, Math.max(0, reading.usedPercent)) : null;
    const resets = finite(reading.resetsAt) && reading.resetsAt >= 0 ? Math.round(reading.resetsAt) : null;
    this.#db
      .prepare(
        `INSERT INTO account_reading (account_id, used_percent, resets_at, limited, reported_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(account_id) DO UPDATE SET used_percent = excluded.used_percent, resets_at = excluded.resets_at,
           limited = excluded.limited, reported_at = excluded.reported_at`,
      )
      .run(accountId, used, resets, reading.limited === true ? 1 : 0, this.#now());
  }

  /** The engine refused this account's sign-in (or took it again). */
  setNeedsSignIn(accountId: string, needs: boolean): void {
    this.#db.prepare('UPDATE account SET needs_sign_in = ? WHERE id = ?').run(needs ? 1 : 0, accountId);
  }

  /** The account's usage now, and the share its limit compares against (uncapped; null: unmeasured). */
  usage(account: AccountRecord): AccountUsage & { readonly share: number | null } {
    const now = this.#now();
    const month = new Date(now);
    const monthStart = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), 1)).toISOString();
    const spent = this.#db
      .prepare(
        `SELECT COALESCE(SUM(u.cost_usd), 0) AS usd, COALESCE(SUM(u.input_tokens + u.output_tokens), 0) AS tokens
         FROM usage_event u JOIN run r ON r.id = u.run_id
         WHERE r.account_id = ? AND u.source = 'result' AND u.created_at >= ?`,
      )
      .get(account.id, monthStart) as { usd: number; tokens: number };
    const monthUsd = Math.max(0, spent.usd);
    const monthTokens = Math.max(0, Math.round(spent.tokens));
    const reading = this.#reading(account, now);
    let share: number | null = null;
    let source: AccountUsage['source'] = 'none';
    let resetsAt: number | null = null;
    if (reading !== null) {
      share = reading.share;
      source = 'reported';
      resetsAt = reading.resetsAt;
    } else if (account.capUsd !== null && account.capUsd > 0) {
      share = (monthUsd / account.capUsd) * 100;
      source = 'spend';
    } else if (account.capTokens !== null && account.capTokens > 0) {
      share = (monthTokens / account.capTokens) * 100;
      source = 'tokens';
    }
    const percent = share === null ? null : Math.min(100, Math.max(0, share));
    return { percent, source, resetsAt, monthUsd, monthTokens, share };
  }

  /** The account is at or past its limit now. */
  atLimit(account: AccountRecord): boolean {
    const { share } = this.usage(account);
    return share !== null && share >= account.limitPercent;
  }

  view(account: AccountRecord): AccountView {
    const { percent, source, resetsAt, monthUsd, monthTokens } = this.usage(account);
    const usage = { percent, source, resetsAt, monthUsd, monthTokens };
    return {
      accountId: account.id,
      kind: account.kind,
      engine: account.engine,
      company: accountCompany(account.kind, account.engine),
      label: account.label,
      planName: account.planName,
      limitPercent: account.limitPercent,
      capUsd: account.capUsd,
      capTokens: account.capTokens,
      ownProfile: account.ownProfile,
      needsSignIn: account.needsSignIn,
      usage,
    };
  }

  /** A plan kind (subscription), for the same-company rule. */
  static isPlan(account: AccountRecord): boolean {
    return (PLAN_KINDS as readonly string[]).includes(account.kind);
  }

  /** The tool's word on the window, when it still holds: a reset that passed makes it stale. */
  #reading(account: AccountRecord, now: number): { share: number; resetsAt: number | null } | null {
    if (account.ownProfile) {
      const row = this.#db
        .prepare('SELECT used_percent, resets_at, limited FROM account_reading WHERE account_id = ?')
        .get(account.id) as { used_percent: number | null; resets_at: number | null; limited: number } | undefined;
      if (!row || (row.resets_at !== null && row.resets_at <= now)) return null;
      if (row.limited === 1) return { share: 100, resetsAt: row.resets_at };
      return row.used_percent === null ? null : { share: row.used_percent, resetsAt: row.resets_at };
    }
    if (account.kind === 'api_key' || account.kind === 'local' || this.#planState === undefined) return null;
    let state: ReturnType<PlanStateReader>;
    try {
      state = this.#planState(account.engine);
    } catch {
      return null;
    }
    if (state === null) return null;
    if (state.full) return { share: 100, resetsAt: state.resetsAt };
    if (state.resetsAt !== null && state.resetsAt <= now) return null;
    return state.usedPercent === null ? null : { share: state.usedPercent, resetsAt: state.resetsAt };
  }

  #must(id: string): AccountRecord {
    const a = this.get(id);
    if (!a) throw new AccountStoreError('ACCOUNT_NOT_FOUND');
    return a;
  }

  #flag(key: string): boolean {
    const row = this.#db.prepare('SELECT value FROM app_meta WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value === '1';
  }

  #setFlag(key: string, on: boolean): void {
    this.#db
      .prepare(
        'INSERT INTO app_meta (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
      )
      .run(key, on ? '1' : '0', this.#stamp());
  }
}
