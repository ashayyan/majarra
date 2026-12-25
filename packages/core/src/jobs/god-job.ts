import type { DatabaseSync } from 'node:sqlite';
import type { BotBlock, GodModeSessionView, GodModeState, JobBlock, ParkedKind } from '@majarra/shared';
import type { ApprovalCall } from '../policy/approval-policy.js';
import type { GodCallContext, GodJudgement } from '../policy/god-mode.js';
import type { ApprovedPurchase } from '../policy/pay-pass.js';
import type { GodAnswer, GodStore } from '../policy/god-store.js';
import { ChatFamily } from '../team/family.js';
import type { CheckApproval } from './evidence.js';
import { readChoices } from './job-protocol.js';
import type { Job, JobItem, ParkedStep } from './job-store.js';

/** God mode's answer to a purchase (core policy/god-mode.ts GodMode.purchase). */
export type GodPurchase = 'ok' | 'off' | 'no_payment' | 'currency' | 'over_cap';

/** What a goal asks of God mode; GodMode is one. With `purchase` alone a goal is never covered. */
export interface JobGodMode {
  purchase(threadId: string, botId: string | null, total: { readonly amount: number; readonly currency: string; readonly seller?: string | undefined }): GodPurchase;
  /** The person said yes to a purchase the cap kept: it may go through once in this chat. */
  approved?(threadId: string, purchase: ApprovedPurchase): boolean;
  covers?(threadId: string, botId: string | null): boolean;
  state?(): GodModeState;
  judge?(context: GodCallContext, call: ApprovalCall): Promise<GodJudgement>;
}

/** The report of a session; GodStore is one. */
export type JobGodReport = Pick<GodStore, 'add' | 'answer'>;

/** Something a tool of Majarra found only the person can do. */
export interface ParkAsk {
  readonly kind: ParkedKind;
  readonly text: string;
  readonly why?: string;
  readonly about?: string;
  /** The page to open for it, without its sign-in parts (browser/page-resume.ts resumableUrl). */
  readonly pageUrl?: string;
}
/** Writes it in the report of the session that covers the chat. False when God mode does not cover it. */
export type ParkForPerson = (threadId: string, ask: ParkAsk) => boolean;

/** A parked step in the report that the person has not answered. */
export interface WaitingEntry extends ParkedStep {
  readonly id: string;
}

/** Why a purchase waits, after what the bot asked. */
const PURCHASE_WAITS: Record<Exclude<GodPurchase, 'ok'> | 'no_total', string> = {
  off: 'It is not known whether the same purchase went through a moment ago.',
  no_payment: 'No payment method is connected.',
  currency: "This total is not in the cap's currency.",
  over_cap: 'This total is more than what is left of the spending cap.',
  no_total: 'The bot named no exact total.',
};
/** The parked purchase: what is paid and to whom comes first, because a yes holds for exactly that. */
export function purchaseWaits(question: string, why: keyof typeof PURCHASE_WAITS, total: BotBlock['total']): ParkedStep {
  const text = `${question} ${PURCHASE_WAITS[why]}`;
  if (total?.seller === undefined) return { kind: 'payment', text };
  const purchase = { amount: total.amount, currency: total.currency.toUpperCase(), seller: total.seller.replace(/\s+/g, ' ') };
  return { kind: 'payment', text: `${String(purchase.amount)} ${purchase.currency} to ${purchase.seller}. ${text}`, purchase };
}

/** The runs behind one turn: its own, those of a team's roles, and those of every helper. */
const TURN_RUNS = `WITH RECURSIVE r(id) AS (
    SELECT ?
    UNION SELECT t.run_id FROM r JOIN model_team_run m ON m.run_id = r.id JOIN model_team_turn t ON t.team_run_id = m.id
    UNION SELECT d.run_id FROM r JOIN delegate_task d ON d.parent_run_id = r.id WHERE d.run_id IS NOT NULL
  )
  SELECT m.text FROM r JOIN message m ON m.run_id = r.id WHERE m.role = 'assistant' ORDER BY m.created_at, m.rowid`;
/** What waits at one step of a job, in the chats that work for it, since the job first worked on it. */
const WAITING = `SELECT id, parked, text, why FROM god_entry
  WHERE thread_id IN (SELECT value FROM json_each(?)) AND item_position = ? AND parked IS NOT NULL AND answer IS NULL
    AND at >= (SELECT MIN(r.started_at) FROM goal_run g JOIN run r ON r.id = g.run_id WHERE g.job_id = ? AND g.position = ?)
  ORDER BY at, rowid`;
const TIE_TO_STEP = 'UPDATE god_entry SET item_position = ? WHERE thread_id = ? AND item_position IS NULL AND parked IS NOT NULL AND answer IS NULL AND at >= ?';
const LAST_SESSION = `SELECT status, ended, ended_at FROM god_session
  WHERE job_id = ?3 OR (scope_kind = 'chat' AND thread_id IN (SELECT value FROM json_each(?1))) OR (scope_kind = 'bot' AND bot_id IN (SELECT value FROM json_each(?2)))
  ORDER BY started_at DESC, rowid DESC LIMIT 1`;
const RAN_SINCE = 'SELECT 1 FROM goal_run g JOIN run r ON r.id = g.run_id WHERE g.job_id = ? AND r.started_at > ? LIMIT 1';
const RUNS_AT = "SELECT g.position FROM goal_run g JOIN run r ON r.id = g.run_id WHERE r.thread_id = ? AND r.status = 'running' ORDER BY r.rowid DESC LIMIT 1";
const SAME_WAITS = 'SELECT 1 FROM god_entry WHERE session_id = ? AND thread_id = ? AND parked = ? AND text = ? AND item_position IS ? AND answer IS NULL LIMIT 1';
const LAST_RUN = 'SELECT r.id, r.engine, r.started_at FROM goal_run g JOIN run r ON r.id = g.run_id WHERE g.job_id = ? AND g.position = ? ORDER BY r.rowid DESC LIMIT 1';

const OVER = 'God mode is over and this goal is not done. Turn it on again to go on without questions, or let me go on and ask you step by step?';
const PAUSED = 'God mode is paused because Majarra was restarted. Press Carry on to go on without questions, or let me go on and ask you step by step?';

/**
 * A goal in God mode (2026-12-24): which session covers it, what goes in the report, and what the
 * report says waits at a step. The session itself, its judge and its cap are GodMode's.
 */
export class JobGod {
  readonly #db: DatabaseSync;
  readonly #godMode: JobGodMode | undefined;
  readonly #report: JobGodReport | undefined;
  readonly #family: ChatFamily;

  constructor(options: { readonly db: DatabaseSync; readonly godMode?: JobGodMode | undefined; readonly report?: JobGodReport | undefined }) {
    this.#db = options.db;
    this.#godMode = options.godMode;
    this.#report = options.report;
    this.#family = new ChatFamily(options.db);
  }

  /** The session that covers the chat now; null when none does. */
  session(threadId: string): GodModeSessionView | null {
    const godMode = this.#godMode;
    if (godMode?.covers === undefined || godMode.state === undefined) return null;
    if (!godMode.covers(threadId, this.#botOf(threadId))) return null;
    const { chats, bots } = this.#above(threadId);
    const on = godMode.state().sessions.filter((s) => s.status === 'on');
    return on.find(({ scope }) => scope.kind === 'chat' && chats.includes(scope.threadId)) ?? on.find(({ scope }) => scope.kind === 'bot' && bots.includes(scope.botId)) ?? null;
  }

  /** The question to ask when the session that covered the job ran out before the job was done; null when none did. */
  over(job: Job): JobBlock | null {
    if (this.#godMode?.covers === undefined) return null;
    const { chats, bots } = this.#above(job.threadId);
    const last = this.#db.prepare(LAST_SESSION).get(JSON.stringify(chats), JSON.stringify(bots), job.id) as { status: string; ended: string | null; ended_at: string | null } | undefined;
    if (last === undefined) return null;
    if (last.status === 'paused') return { kind: 'god_over', question: PAUSED };
    // The person ended it, or the job did: nothing to ask.
    if (last.ended_at === null || !['window', 'app_closed', 'broken_seal'].includes(last.ended ?? '')) return null;
    if (last.ended_at < job.createdAt || this.#db.prepare(RAN_SINCE).get(job.id, last.ended_at) !== undefined) return null;
    return { kind: 'god_over', question: OVER };
  }

  /** The same thing at the same step waits once, however often a bot asks for it. */
  readonly ask: ParkForPerson = (threadId, { kind, text, why, about, pageUrl }) => {
    const session = this.session(threadId);
    if (session === null || this.#report === undefined) return false;
    let position: number | null = null;
    for (const id of this.#above(threadId).chats) {
      const at = this.#db.prepare(RUNS_AT).get(id) as { position: number | null } | undefined;
      if (at === undefined) continue;
      position = at.position;
      break;
    }
    if (this.#db.prepare(SAME_WAITS).get(session.id, threadId, kind, text, position) !== undefined) return true;
    this.#report.add({
      sessionId: session.id,
      kind: 'parked',
      parked: kind,
      threadId,
      text,
      ...(position !== null && { itemPosition: position }),
      ...(why !== undefined && { why }),
      ...(about !== undefined && { about }),
      ...(pageUrl !== undefined && { pageUrl }),
    });
    return true;
  };

  purchase(threadId: string, total: { readonly amount: number; readonly currency: string; readonly seller?: string | undefined } | undefined): GodPurchase | 'no_total' {
    return total === undefined ? 'no_total' : (this.#godMode?.purchase(threadId, null, total) ?? 'off');
  }

  /** The turn that begins makes a purchase the person approved. */
  approved(threadId: string, purchase: ApprovedPurchase): void {
    this.#godMode?.approved?.(threadId, purchase);
  }

  /** A script check, judged as the command it runs. */
  async judge(job: Job, item: JobItem, approval: CheckApproval, signal: AbortSignal): Promise<GodJudgement> {
    const run = this.#db.prepare(LAST_RUN).get(job.id, item.position) as { id: string; engine: string; started_at: string } | undefined;
    if (this.#godMode?.judge === undefined || run === undefined) return { action: 'off' };
    const judged = await this.#godMode.judge(
      { threadId: job.threadId, botId: this.#botOf(job.threadId), runId: run.id, toolCallId: `check-${approval.key}`, engine: run.engine, unattended: false, startedAt: Date.parse(run.started_at), signal },
      { tool: 'Bash', engineRisk: 'high', input: { command: approval.command } },
    );
    // The turn is over, so the judge could not tell the step; it belongs to the one that is checked.
    if (judged.action === 'park') this.#db.prepare(TIE_TO_STEP).run(item.position, job.threadId, run.started_at);
    return judged;
  }

  // -------------------------------------------------------------- the report

  /** Writes down what the bot, its team and its helpers chose in a turn. */
  chose(session: GodModeSessionView, job: Job, position: number | null, runId: string): void {
    const seen = new Set<string>();
    for (const { text } of this.#db.prepare(TURN_RUNS).all(runId) as { text: string }[]) {
      for (const { question, choice, why, instead } of readChoices(text)) {
        const said = /[?:]$/.test(question) ? `${question} ${choice}` : `${question}: ${choice}`;
        if (seen.has(said)) continue;
        seen.add(said);
        const reason = [why, instead.length > 0 ? `Instead of: ${instead.join(', ')}` : ''].filter((t) => t !== '').join(/[.!?]$/.test(why) ? ' ' : '. ');
        this.#add(session, job, position, { kind: 'chose', text: said, ...(reason !== '' && { why: reason }) });
      }
    }
  }

  done(session: GodModeSessionView, job: Job, item: JobItem, proof: string): void {
    this.#add(session, job, item.position, { kind: 'done', text: item.title, why: proof });
  }

  parked(session: GodModeSessionView, job: Job, item: JobItem, parked: { readonly kind: ParkedKind; readonly text: string }, more: { readonly why?: string | undefined; readonly about?: string | undefined }): void {
    this.#add(session, job, item.position, {
      kind: 'parked',
      parked: parked.kind,
      text: parked.text,
      ...(more.why !== undefined && { why: more.why }),
      ...(more.about !== undefined && { about: more.about }),
    });
  }

  /** What waits for the person at a step, oldest first. */
  waiting(job: Job, position: number): WaitingEntry[] {
    const chats = [job.threadId, ...this.#family.descendants(job.threadId).map((m) => m.threadId)];
    const rows = this.#db.prepare(WAITING).all(JSON.stringify(chats), position, job.id, position) as { id: string; parked: ParkedKind; text: string; why: string | null }[];
    return rows.map((r) => ({ id: r.id, kind: r.parked, text: r.why === null ? r.text : `${r.text}: ${r.why}` }));
  }

  /** Answers one entry of the report. False when it was answered before, or there is none. */
  answer(entryId: string, answer: GodAnswer, text?: string): boolean {
    return this.#report?.answer(entryId, answer, text) ?? false;
  }

  /** Where a parked entry belongs; null when there is no such entry. */
  placeOf(entryId: string): { readonly chats: readonly string[]; readonly position: number | null; readonly text: string; readonly kind: ParkedKind } | null {
    const row = this.#db.prepare('SELECT thread_id, item_position, text, parked FROM god_entry WHERE id = ? AND parked IS NOT NULL').get(entryId) as
      | { thread_id: string | null; item_position: number | null; text: string; parked: ParkedKind }
      | undefined;
    if (row === undefined) return null;
    return { chats: row.thread_id === null ? [] : [row.thread_id, ...this.#family.parentsOf(row.thread_id)], position: row.item_position, text: row.text, kind: row.parked };
  }

  #add(session: GodModeSessionView, job: Job, position: number | null, entry: Omit<Parameters<JobGodReport['add']>[0], 'sessionId' | 'threadId' | 'itemPosition'>): void {
    this.#report?.add({ ...entry, sessionId: session.id, threadId: job.threadId, ...(position !== null && { itemPosition: position }) });
  }

  #botOf(threadId: string): string | null {
    return (this.#db.prepare('SELECT bot_id FROM thread WHERE id = ?').get(threadId) as { bot_id: string | null } | undefined)?.bot_id ?? null;
  }

  /** The chat with those it works for, and their bots. */
  #above(threadId: string): { readonly chats: string[]; readonly bots: string[] } {
    const chats = [threadId, ...this.#family.parentsOf(threadId)];
    return { chats, bots: chats.flatMap((id) => this.#botOf(id) ?? []) };
  }
}

/** For Majarra's own tools (the browser, the .env writer): what only the person can do waits in God mode's report. */
export function createParkForPerson(options: { readonly db: DatabaseSync; readonly godMode: JobGodMode; readonly report: JobGodReport }): ParkForPerson {
  return new JobGod(options).ask;
}
