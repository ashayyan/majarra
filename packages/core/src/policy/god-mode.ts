import { randomUUID } from 'node:crypto';
import {
  GOD_MODE_ATTENDED_MINUTES,
  GOD_MODE_CAP_MAX,
  godPhraseMatches,
  toolTarget,
  type GodModeCurrency,
  type GodModeScope,
  type GodModeSessionView,
  type GodModeState,
  type GodModeTarget,
  type GodModeWindow,
  type ParkedKind,
} from '@majarra/shared';
import type { ButtonInfo } from '../browser/field-guard.js';
import type { ScreenSpot } from '../pc/screen-spot.js';
import { enginePolicy } from '../engines/engine-policy.js';
import { godScan, type ApprovalCall } from './approval-policy.js';
import { connectorTool, toolWords } from './connector-policy.js';
import { godFloorFor, type GodFloor } from './god-floors.js';
import { judgeStep, stepFingerprint } from './god-judge.js';
import type { GodPlace, GodPlaces } from './god-places.js';
import { decideRestart } from './god-restart.js';
import type { GodEnding, GodSession, GodSnapshotRef, GodStore, NewGodEntry, StoredGodEntry } from './god-store.js';
import type { OpenPurchase, StepContext, StepJudgement } from './god-verdict.js';
import { otherPayee, payeeOf, payeesOf, type ApprovedPurchase } from './pay-pass.js';
import { spendAmount } from './spend-amount.js';

/**
 * God mode (owner, 2026-12-17): "the agent can do whatever it wants from A to Z: purchase, order,
 * and on its own PC move apps, delete, install apps. It will not work until you enable it, and we
 * show a screen warning that it's risky."
 *
 * The person turns it on for one chat or one bot, on this PC or on one other computer, from a
 * full-screen warning, by typing the phrase, with a time window and a spending cap. A session
 * covers the chat and every chat that works for it, never one above it, beside it or a routine's
 * run, and only while that chat works on the session's computer.
 *
 * In a covered run nobody is asked. Each step is judged (god-judge.ts): it goes, goes once a copy
 * is kept, is sent back to the bot with a note, waits in the report for the person while the bot
 * goes on with the rest, or is refused at a floor. The person's Allow once lets that exact step
 * through, once, and no floor with it.
 *
 * Sessions outlive the app (god-store.ts). After a crash or an update a session carries on; after
 * any other restart it is paused until the person presses Carry on (god-restart.ts). It ends at the
 * end of its window, at the end of the job it covers, at the kill switch and when the app is closed.
 */

export { godFloorFor, spendAmount, type ApprovedPurchase, type GodFloor };

export type GodJudgement =
  /** No session covers the call: the ordinary policy decides. */
  | { readonly action: 'off' }
  | { readonly action: 'allow'; readonly spend?: { readonly amount: number; readonly currency: GodModeCurrency }; readonly pass?: true }
  /** Not run; the bot is told why and does it another way. */
  | { readonly action: 'send_back'; readonly note: string }
  /** Not run; it waits in the report for the person, and the bot goes on with the rest. */
  | { readonly action: 'park'; readonly note: string }
  | { readonly action: 'refuse'; readonly floor: GodFloor; readonly note: string };

/** Who asks, and about which run. */
export interface GodCallContext {
  readonly threadId: string;
  readonly botId: string | null;
  readonly runId: string;
  readonly toolCallId: string;
  /** The engine of the run, for its terms; null when it is not known. */
  readonly engine: string | null;
  /** The run started with nobody watching: a routine, or a message from outside. Never covered. */
  readonly unattended: boolean;
  /** When the run started. */
  readonly startedAt: number;
  /** The run is over, so the answer is not needed any more. */
  readonly signal: AbortSignal;
}

/** A rule of the person that keeps a step for them. */
export interface GodHold {
  readonly why: string;
}

/** How long a counted purchase keeps one pay button open in the browser, and an approved one its pay step. */
export const GOD_PASS_MS = 10 * 60_000;

/** A yes that was not used still counts: God mode is on, or it was cut off no longer ago than that. */
const isFresh = ({ status, heartbeatAt }: GodSession, yesAt: number | undefined, now: number): boolean =>
  status === 'on' || now - Date.parse(heartbeatAt) <= GOD_PASS_MS || (yesAt !== undefined && now - yesAt <= GOD_PASS_MS);
/** Notes of one step of the job before it waits for the person. */
const SEND_BACKS_MAX = 3;
/** How often a step is judged anew because a script or what is left of the cap changed meanwhile. */
const LOOKS_MAX = 3;
const NOTE_MAX = 500;

const OVER = 'God mode is over, so this step did not run. Stop here and say what is left to do.';
const STOPPED = 'The run was stopped.';
const NEEDS_YOU = 'This plan needs you at the computer.';
const NO_COPY = 'A copy of what this changes could not be kept, so it did not run. Make it smaller, or do it another way.';
const CHANGING = 'The files this step uses keep changing. Wait until they are ready, then try again.';
const MAYBE_BOUGHT = 'Check whether this was bought.';
const waits = (why: string): string => `${why} It waits for the person now. Go on with the rest and do not try it again.`;
const ANSWERED = {
  skip: 'The person said to skip this step. Go on without it.',
  done: 'The person did this step already. Go on with the next one.',
  text: 'The person answered this step. Read the answer and go on.',
  allow: '',
} as const;

// ---------------------------------------------------------------- sessions

export class GodModePhraseError extends Error {
  constructor() {
    super('The confirmation phrase was not typed');
    this.name = 'GodModePhraseError';
  }
}

export type GodModeEnd = 'person' | 'window' | 'job_end' | 'kill_switch' | 'app_closed';
const END_WORDS: Record<GodModeEnd, string> = { person: 'person', window: 'window', job_end: 'job end', kill_switch: 'kill switch', app_closed: 'app closed' };
const ENDING: Record<GodModeEnd, GodEnding> = { person: 'person', window: 'window', job_end: 'done', kill_switch: 'kill_switch', app_closed: 'app_closed' };
/** Ends that nobody asked for right then. */
const RAN_OUT: ReadonlySet<GodEnding> = new Set(['window', 'done', 'app_closed']);

export interface GodModeAuditEntry {
  readonly summary: string;
  readonly threadId?: string;
  readonly botId?: string;
}

export interface GodModeEnableInput {
  readonly scope: GodModeScope;
  /** Left out: this PC. */
  readonly target?: GodModeTarget;
  readonly minutes: GodModeWindow;
  readonly untilJobEnd: boolean;
  readonly cap: number;
  readonly currency: GodModeCurrency;
  readonly phrase: string;
}

/**
 * Why it was not turned on: the chat works somewhere else or its computer is gone; Windows over
 * SSH runs no programs for a bot; no engine of the chat may work that long with nobody there.
 */
export type GodModeEnabled = 'ok' | 'not_that_place' | 'no_programs_there' | 'engine_needs_you';

export interface GodModeOptions {
  readonly now?: () => number;
  readonly newId?: () => string;
  /** Each turn on, turn off, refusal and counted purchase (main writes them as audit kind god_mode). */
  readonly audit?: (entry: GodModeAuditEntry) => void;
  /** A connected app that can pay is there. Absent: none, so every purchase waits. */
  readonly paymentReady?: () => boolean;
  /** The bot a chat belongs to, so a bot's session covers its chats. */
  readonly botOf?: (threadId: string) => string | undefined;
  /** Sessions started, ended or changed (main starts or stops the PC control it gives). */
  readonly onChange?: () => void;
  /** The chats that work for a chat, and that it works for. Absent: a chat stands alone. */
  readonly family?: { covers(top: string, threadId: string): boolean; parentsOf(threadId: string): readonly string[]; descendants(threadId: string): readonly { readonly threadId: string }[] };
  /** Where a chat's turns run now. Absent: this PC. */
  readonly targetOf?: (threadId: string) => GodModeTarget;
  /** What a computer is good for; null when it is gone. */
  readonly runsPrograms?: (machineId: string) => boolean | null;
  /** A routine's run is going on in this very chat, or (`last`) its latest run was a routine's. */
  readonly routineRuns?: (threadId: string, last: boolean) => boolean;
  /** The engines the chats of a scope may use, for a session past the attended time. */
  readonly enginesOf?: (scope: GodModeScope) => readonly string[];
  /** The goal's job and step a chat works on now. */
  readonly itemOf?: (threadId: string) => { readonly jobId: string; readonly position: number | null } | null;
  /** Folders, readers and copies. Absent: every command and every file step waits. */
  readonly places?: GodPlaces;
  /** What stands at a target of the page the chat's bot has open (BrowserTools.button). Absent: every click waits. */
  readonly buttonAt?: (threadId: string, target: string) => Promise<ButtonInfo | null>;
  /** What a click or a key of the chat's bot meets in the app in front (PcTools.spot). Absent: every click there waits. */
  readonly spotAt?: (threadId: string, call: ApprovalCall, at: 'point' | 'focus') => Promise<ScreenSpot | null>;
  /** Keeps the sessions and their reports. Absent: they are gone with the app. */
  readonly store?: GodStore;
  /** Of the computer, as it runs now (it changes when the computer restarts). */
  readonly bootId?: string;
  readonly appVersion?: string;
  /** A step was parked: the goal's step waits for the person. */
  readonly onParked?: (entry: StoredGodEntry) => void;
}

interface Session {
  data: GodSession;
  /** In hundredths, so sums stay exact. */
  spentCents: number;
  /** A run started on a chat it covers since it was turned on. */
  engaged: boolean;
  /** When the person was last at the computer for it: the start, Carry on, or an answer in the app. */
  attendedFrom: number;
  /** Open pay-button passes, each from one counted purchase. */
  passes: { readonly until: number; readonly entryId: string | null; readonly sum: OpenPurchase }[];
  /** Purchases over the cap that the person approved, by the chat they are for. Not counted before they are made. */
  readonly approved: Map<string, { readonly until: number; readonly purchase: ApprovedPurchase }>;
  /** Purchases under way: run and tool call → their entry. */
  readonly buying: Map<string, { readonly entryIds: readonly string[]; readonly payment: Payment | null }>;
  /** Payments that nobody knows the end of, through an app or in the browser. */
  readonly unknown: Payment[];
  /** The entries of what was counted since the app started, with their chat: more is known of them than the store keeps. */
  readonly counted: Map<string, string>;
  /** Notes for one step of the job, or for one chat without a job, since something of it was parked. */
  readonly sentBack: Map<string, number>;
  /** The record of the server's system is in the report. */
  recorded: boolean;
  /** Ends the copies that are being made when it ends. */
  readonly over: AbortController;
}

/** What a payment is known by, whichever tool or page makes it: the sum, its currency, and who is paid. */
interface Payment {
  /** In hundredths. More than one where the page asked for another sum than the purchase had. */
  readonly sums: readonly number[];
  readonly currency: string;
  readonly payees: readonly string[];
  /** When it began. */
  readonly at: number;
}
/** What the store keeps of it: no seller, so after a restart the sum alone holds the next one. */
const keptOf = (sum: number, currency: string): string => JSON.stringify(['pay', sum, currency]);
/** One payment, for all that is known: the same sum, and nothing says that somebody else is paid. */
const samePayment = (a: Payment, b: Payment): boolean =>
  a.currency === b.currency &&
  a.sums.some((sum) => b.sums.includes(sum)) &&
  (a.payees.length === 0 || b.payees.length === 0 || a.payees.some((one) => b.payees.some((other) => !otherPayee(one, other))));

const openPayments = ({ unknown, buying }: Session): Payment[] => [...unknown, ...[...buying.values()].flatMap(({ payment }) => (payment === null ? [] : [payment]))];
/** The sum an entry of the report was counted with. */
const countedSum = ({ text }: StoredGodEntry): { readonly amount: number; readonly currency: string } | null => {
  const said = /^(\d+(?:\.\d+)?) ([A-Z]{3}): /.exec(text);
  return said === null ? null : { amount: Number(said[1]), currency: said[2] ?? '' };
};

/** What is remembered of a session that ended, for the runs that were going on. */
interface Gone {
  readonly data: GodSession;
  readonly at: number;
}

const GONE_MAX = 50;
const scopeKey = (s: GodModeScope): string => (s.kind === 'chat' ? `chat:${s.threadId}` : `bot:${s.botId}`);
const where = (s: GodModeScope): { threadId?: string; botId?: string } => (s.kind === 'chat' ? { threadId: s.threadId } : { botId: s.botId });
const sameTarget = (a: GodModeTarget, b: GodModeTarget): boolean => (a.kind === 'pc' ? b.kind === 'pc' : b.kind === 'machine' && a.machineId === b.machineId);
const THIS_PC: GodModeTarget = { kind: 'pc' };
const ids = (id: string | null | undefined): string[] => (id === null || id === undefined ? [] : [id]);
const callKey = (runId: string, toolCallId: string): string => JSON.stringify([runId, toolCallId]);
const iso = (at: number): string => new Date(at).toISOString();

/** A step in a few words, for the report. The store masks what is secret in it. */
function stepText(call: ApprovalCall): string {
  const about = toolTarget(call.input);
  const app = connectorTool(call.tool);
  const what = godScan.isShell(call.tool) ? 'Run' : app === null ? call.tool : `${app.server.replace(/^majarra\//, '')}: ${toolWords(app.name).join(' ')}`;
  return about === null ? what : `${what}: ${about}`;
}

export class GodMode {
  readonly #o: GodModeOptions;
  readonly #now: () => number;
  readonly #newId: () => string;
  /** Scope key → its session; one per chat or bot. */
  readonly #sessions = new Map<string, Session>();
  readonly #gone: Gone[] = [];
  /** Approved purchases that were made: opening one again changes nothing. */
  readonly #made = new WeakSet<ApprovedPurchase>();
  /** Ended sessions whose end is not in the store yet. */
  #unsaved: GodSession[] = [];

  constructor(options: GodModeOptions = {}) {
    this.#o = options;
    this.#now = options.now ?? Date.now;
    this.#newId = options.newId ?? randomUUID;
  }

  /** Turn it on for a chat or a bot; a second time for the same one replaces the first, and what still waits moves to it. Throws GodModePhraseError. */
  enable(input: GodModeEnableInput): GodModeEnabled {
    if (!godPhraseMatches(input.phrase)) throw new GodModePhraseError();
    const target = input.target ?? THIS_PC;
    if (target.kind === 'machine') {
      const runs = this.#o.runsPrograms?.(target.machineId) ?? null;
      if (runs === null) return 'not_that_place';
      if (!runs) return 'no_programs_there';
    }
    if (input.scope.kind === 'chat' && !sameTarget(this.#targetOf(input.scope.threadId), target)) return 'not_that_place';
    if (input.minutes > GOD_MODE_ATTENDED_MINUTES) {
      const engines = this.#o.enginesOf?.(input.scope) ?? [];
      if (engines.length > 0 && !engines.some(worksAlone)) return 'engine_needs_you';
    }
    this.sweep();
    const cap = Math.min(GOD_MODE_CAP_MAX, Math.max(0, Math.round(input.cap * 100) / 100));
    const key = scopeKey(input.scope);
    this.sweep();
    const replaced = this.#sessions.get(key);
    const before = replaced?.data;
    this.#end(key, 'person');
    const now = this.#now();
    const session = fresh({
      id: this.#newId(),
      scope: input.scope,
      jobId: input.scope.kind === 'chat' ? (this.#o.itemOf?.(input.scope.threadId)?.jobId ?? null) : null,
      target,
      startedAt: iso(now),
      endsAt: iso(now + input.minutes * 60_000),
      leftMs: null,
      untilJobEnd: input.untilJobEnd,
      cap,
      currency: input.currency,
      spent: 0,
      status: 'on',
      ended: null,
      endedAt: null,
      heartbeatAt: iso(now),
      bootId: this.#o.bootId ?? '',
      appVersion: this.#o.appVersion ?? '',
    });
    if (replaced !== undefined) session.unknown.push(...openPayments(replaced));
    this.#o.store?.save(session.data);
    // A yes counts on while God mode stays on, and as long as any other one after it ran out. Not past Stop.
    this.#o.store?.carryWaiting(session.data.id, ({ id, ended, endedAt }, yesAt) => {
      if (id === before?.id) return isFresh(before, yesAt, now);
      const gone = endedAt === null ? 0 : Date.parse(endedAt);
      if (yesAt !== undefined && yesAt > gone) return now - yesAt <= GOD_PASS_MS;
      return ended !== null && RAN_OUT.has(ended) && now - gone <= GOD_PASS_MS;
    });
    this.#sessions.set(key, session);
    this.#audit(session, `on: ${input.minutes} min${input.untilJobEnd ? ', until job ends' : ''}, cap ${cap} ${input.currency}`);
    this.#o.onChange?.();
    return 'ok';
  }

  /** Once, when the app starts: the sessions that were open when it went away. */
  restart(app: { readonly crashed: boolean; readonly updated: boolean }): void {
    const { store } = this.#o;
    if (store === undefined) return;
    const now = this.#now();
    const bootId = this.#o.bootId ?? '';
    for (const data of store.open()) {
      const next = decideRestart({ session: data, bootId, ...app, now });
      const session = fresh(data);
      const key = scopeKey(data.scope);
      this.#sessions.set(key, session);
      // What was being paid for then may have gone through.
      for (const bought of store.loseSight(data.id)) {
        this.#unsure(session, bought);
        const sum = countedSum(bought);
        if (sum !== null) session.unknown.push(this.#payment(sum, []));
      }
      if (next === 'end') this.#end(key, 'app_closed');
      else if (data.status === 'on' && Date.parse(data.endsAt) <= (next === 'pause' ? Date.parse(data.heartbeatAt) : now)) this.#end(key, 'window');
      else if (next === 'pause' && data.status === 'on') {
        this.#save(session, { status: 'paused', leftMs: Math.max(0, Date.parse(data.endsAt) - Date.parse(data.heartbeatAt)) });
        this.#audit(session, 'paused: the app was restarted');
      } else if (next === 'carry_on') this.#save(session, { heartbeatAt: iso(now) });
    }
    this.#o.onChange?.();
  }

  /** Carry on: a paused session goes on for the time it had left. False when there is none with that id. */
  confirm(id: string): boolean {
    const session = [...this.#sessions.values()].find((s) => s.data.id === id && s.data.status === 'paused');
    if (session === undefined) return false;
    const now = this.#now();
    session.attendedFrom = now;
    const { data } = session;
    this.#o.store?.takeBackYes(id, (yesAt) => isFresh(data, yesAt, now));
    this.#save(session, { status: 'on', endsAt: iso(now + (session.data.leftMs ?? 0)), leftMs: null, heartbeatAt: iso(now), bootId: this.#o.bootId ?? '' });
    this.#audit(session, 'carried on: person');
    this.#o.onChange?.();
    return true;
  }

  /** Every minute: how long the app was away can be told after a restart. */
  beat(): void {
    this.sweep();
    this.#unsaved = this.#unsaved.filter((data) => !this.#saveEnd(data));
    for (const [key, session] of [...this.#sessions]) {
      if (session.data.status !== 'on') continue;
      try {
        this.#save(session, { heartbeatAt: iso(this.#now()) });
      } catch {
        // Its chat or bot was deleted, and its row with it.
        this.#end(key, 'person');
      }
    }
  }

  /** Turn one session off, or every session when none is named. */
  stop(id: string | undefined, by: GodModeEnd = 'person'): void {
    let changed = false;
    for (const [key, s] of [...this.#sessions]) if (id === undefined || s.data.id === id) changed = this.#end(key, by) || changed;
    if (changed) this.#o.onChange?.();
  }

  /** Ends the sessions whose window has run out; main calls it on a timer too. */
  sweep(): void {
    const now = this.#now();
    let changed = false;
    for (const [key, { data }] of [...this.#sessions]) if (data.status === 'on' && now >= Date.parse(data.endsAt)) changed = this.#end(key, 'window') || changed;
    if (changed) this.#o.onChange?.();
  }

  /** A run started on a chat: the sessions covering it are now working on a job. */
  runStarted(threadId: string): void {
    for (const s of this.#covering(threadId, null)) {
      s.engaged = true;
      const jobId = s.data.jobId ?? this.#o.itemOf?.(threadId)?.jobId ?? null;
      if (jobId !== s.data.jobId) this.#save(s, { jobId });
    }
  }

  /** The job on a chat ended (a goal job, or the reply when there is none). */
  jobEnded(threadId: string): void {
    let changed = false;
    for (const s of this.#covering(threadId, null)) if (s.data.untilJobEnd && s.engaged) changed = this.#end(scopeKey(s.data.scope), 'job_end') || changed;
    if (changed) this.#o.onChange?.();
  }

  /** True when a session on this PC covers the bot itself or one of its chats (PcControl lets it use every app). */
  coversBot(botId: string): boolean {
    return this.coveredBots().includes(botId);
  }

  /** The bots a session on this PC covers now. */
  coveredBots(): string[] {
    this.sweep();
    const out = new Set<string>();
    for (const { data } of this.#sessions.values()) {
      if (data.status !== 'on' || data.target.kind !== 'pc') continue;
      if (data.scope.kind === 'bot') out.add(data.scope.botId);
      else {
        for (const id of [data.scope.threadId, ...(this.#o.family?.descendants(data.scope.threadId) ?? []).map((m) => m.threadId)]) {
          const bot = this.#o.botOf?.(id);
          if (bot !== undefined) out.add(bot);
        }
      }
    }
    return [...out];
  }

  /** True when a session covers this chat now. */
  covers(threadId: string, botId: string | null): boolean {
    return this.#covering(threadId, botId).length > 0;
  }

  /** The person answered something of the chat at the computer: the attended time starts again. */
  here(threadId: string): void {
    for (const session of this.#covering(threadId, null)) session.attendedFrom = this.#now();
  }

  /** True when a session covers the chat and nobody was at the computer for it for the attended time. */
  unattended(threadId: string): boolean {
    const [session] = this.#covering(threadId, null);
    return session !== undefined && this.#alone(session);
  }

  /** Where a chat's commands run and its files are, covered or not: the rules of the person read commands there. */
  async placeOf(threadId: string): Promise<GodPlace | null> {
    return (await this.#o.places?.of(threadId, this.#targetOf(threadId)).catch(() => null)) ?? null;
  }

  /** PolicyEngine's question for one call. `hold`: a rule of the person keeps the step for them. */
  async judge(ctx: GodCallContext, call: ApprovalCall, hold?: GodHold): Promise<GodJudgement> {
    const session = this.#sessionFor(ctx);
    if (session === undefined) return this.#overFor(ctx);
    const why = hold?.why ?? (this.#alone(session) && !worksAlone(ctx.engine) ? NEEDS_YOU : undefined);
    const signal = AbortSignal.any([session.over.signal, ctx.signal]);
    let kept: { readonly place: GodPlace | null; readonly found: StepJudgement } | null = null;
    const copies: GodSnapshotRef[] = [];
    for (let look = 0; look < LOOKS_MAX; look++) {
      const at = (await this.#o.places?.of(ctx.threadId, session.data.target).catch(() => null)) ?? null;
      const context = await this.#stepContext(session, at, ctx.threadId);
      const found = await judgeStep(call, context);
      if (signal.aborted) return this.#stopped(ctx, call, hold);
      const { verdict } = found;
      if (verdict.do === 'refuse') return this.#refuse(session, ctx, call, verdict.floor);

      const fingerprint = call.input === undefined ? null : stepFingerprint(call, at?.place ?? null, found.hashes);
      const allowed = fingerprint !== null && this.#o.store?.isAllowed(session.data.id, fingerprint) === true;
      if (!allowed) {
        if (why !== undefined) return this.#park(session, ctx, call, 'step', why, fingerprint);
        if (verdict.do === 'park') return this.#park(session, ctx, call, verdict.kind, verdict.why, fingerprint);
        if (verdict.do === 'send_back') return this.#sendBack(session, ctx, call, verdict.note, fingerprint);
        if (verdict.do === 'go' && this.#mayBeSecond(session, ctx, call, verdict)) {
          return this.#park(session, ctx, call, 'payment', `The same purchase was made a moment ago, and it is not known how it ended. ${MAYBE_BOUGHT}`, fingerprint);
        }
      }
      if (verdict.do === 'snapshot' && !(kept !== null && sameStep(kept, at, found))) {
        const refs = at === null ? null : await this.#copies(session, at, found, signal);
        if (signal.aborted) return this.#stopped(ctx, call, hold);
        if (refs === null) return this.#sendBack(session, ctx, call, NO_COPY, fingerprint);
        copies.push(...refs);
        kept = { place: at, found };
        // Making a copy takes time: what the step runs is read once more.
        continue;
      }
      // What is left of the cap and the open passes may have changed while the step was judged.
      if (verdict.do === 'go' && verdict.approved) {
        const approved = this.#approvedFor(session, ctx.threadId);
        if (approved === undefined || approved[1] !== context.approved) continue;
        if (allowed && this.#o.store?.takeAllowed(session.data.id, fingerprint ?? '') !== true) continue;
        return this.#buyApproved(session, ctx, call, approved);
      }
      if (verdict.do === 'go' && ((verdict.spend !== undefined && !allowed && cents(verdict.spend.amount) > this.#leftCents(session)) || (verdict.pass && this.#openPass(session, verdict.paid) === undefined))) continue;
      if (allowed && this.#o.store?.takeAllowed(session.data.id, fingerprint ?? '') !== true) continue;
      return this.#allow(session, ctx, call, verdict, copies, allowed);
    }
    return this.#sendBack(session, ctx, call, CHANGING, null);
  }

  /** The engine says how a call ended. */
  toolEnded(runId: string, toolCallId: string, ok: boolean): void {
    for (const session of this.#sessions.values()) this.#settleBuying(session, callKey(runId, toolCallId), ok);
  }

  /** A run is over: a purchase with no result yet may or may not have gone through. */
  runEnded(runId: string): void {
    for (const session of this.#sessions.values()) for (const key of [...session.buying.keys()]) if ((JSON.parse(key) as [string, string])[0] === runId) this.#settleBuying(session, key, false);
  }

  /**
   * A purchase the bot got ready, with its total (goal mode's purchase block). 'ok' counts it
   * against the cap and opens one pay button in the browser, on a page of its seller, for GOD_PASS_MS.
   */
  purchase(threadId: string, botId: string | null, total: { readonly amount: number; readonly currency: string; readonly seller?: string | undefined }): 'ok' | 'off' | 'no_payment' | 'currency' | 'over_cap' {
    const [session] = this.#covering(threadId, botId);
    if (!session) return 'off';
    if (!this.#paymentReady()) return 'no_payment';
    if (total.currency.toUpperCase() !== session.data.currency || !Number.isFinite(total.amount) || total.amount < 0) return 'currency';
    if (cents(total.amount) > this.#leftCents(session)) return 'over_cap';
    // The same purchase, and nobody knows how the first one ended: the person decides.
    const seller = total.seller?.replace(/\s+/g, ' ').trim();
    const same = keptOf(cents(total.amount), session.data.currency);
    const elsewhere = new Set([...session.counted].flatMap(([id, chat]) => (chat === threadId ? [] : [id])));
    if (this.#o.store?.isBuying(session.data.id, same, elsewhere) === true || this.#isBuying(session, this.#payment({ amount: total.amount, currency: session.data.currency }, seller ? [seller] : []))) return 'off';
    const entry = this.#count(session, threadId, total.amount, seller ? `A purchase in the browser from ${seller}` : 'A purchase in the browser', same);
    session.passes.push({ until: this.#now() + GOD_PASS_MS, entryId: entry, sum: { amount: total.amount, currency: session.data.currency, ...(seller && { seller }) } });
    return 'ok';
  }

  /**
   * The person said yes to a purchase that `purchase` left to them. Its pay step goes through once
   * in this chat, or in one that works for it, within GOD_PASS_MS. A turn that was cut short may
   * open the same purchase again. False when no session covers the chat, or it was made already.
   */
  approved(threadId: string, purchase: ApprovedPurchase): boolean {
    const [session] = this.#covering(threadId, null);
    if (session === undefined || this.#made.has(purchase)) return false;
    session.approved.set(threadId, { until: this.#now() + GOD_PASS_MS, purchase });
    this.#audit(session, `purchase over the cap approved: ${purchase.amount} ${purchase.currency}`);
    return true;
  }

  state(): GodModeState {
    this.sweep();
    return { sessions: [...this.#sessions.values()].map((s) => this.#view(s)), paymentReady: this.#paymentReady() };
  }

  // -------------------------------------------------------------- the answers

  #allow(session: Session, ctx: GodCallContext, call: ApprovalCall, verdict: StepJudgement['verdict'], refs: readonly GodSnapshotRef[], allowed: boolean): GodJudgement {
    const text = stepText(call);
    for (const snapshot of refs) this.#add(session, ctx.threadId, { kind: 'snapshot', text, snapshot });
    if (verdict.do === 'snapshot') {
      if (verdict.copies.some((copy) => copy.of === 'system')) this.#add(session, ctx.threadId, { kind: 'changed', text });
      for (const name of verdict.keeps ?? []) this.#add(session, ctx.threadId, { kind: 'keeps_running', text: name });
    }
    if (verdict.do === 'go' && verdict.sent) this.#add(session, ctx.threadId, { kind: 'sent', text });
    const key = callKey(ctx.runId, ctx.toolCallId);
    if (verdict.do === 'go' && verdict.pass) {
      const pass = this.#openPass(session, verdict.paid);
      session.passes = session.passes.filter((p) => p !== pass);
      session.buying.set(key, { entryIds: ids(pass?.entryId), payment: pass === undefined ? null : this.#paymentFor(pass.sum) });
      return { action: 'allow', pass: true };
    }
    if (allowed && verdict.do === 'park' && verdict.buys !== undefined) return this.#buyAllowed(session, ctx, call, verdict.buys);
    // The person allowed a purchase that the cap or its currency would have kept.
    const spend = verdict.do === 'go' ? verdict.spend : allowed && verdict.do === 'park' && verdict.kind === 'payment' ? this.#readable(session, call) : undefined;
    if (spend === undefined) return { action: 'allow' };
    const payment = this.#payment(spend, payeesOf(call.input));
    session.buying.set(key, { entryIds: ids(this.#count(session, ctx.threadId, spend.amount, text, keptOf(cents(spend.amount), spend.currency))), payment });
    return { action: 'allow', spend };
  }

  #buyApproved(session: Session, ctx: GodCallContext, call: ApprovalCall, [chat, purchase]: readonly [string, ApprovedPurchase], made: ApprovedPurchase = purchase): GodJudgement {
    this.#made.add(made);
    session.approved.delete(chat);
    const { amount } = purchase;
    const { currency } = session.data;
    const entryId = this.#count(session, ctx.threadId, amount, `from ${purchase.seller}, ${stepText(call)}`, keptOf(cents(amount), purchase.currency), purchase.currency);
    session.buying.set(callKey(ctx.runId, ctx.toolCallId), { entryIds: ids(entryId), payment: this.#paymentFor(purchase, made.amount) });
    return purchase.currency === currency ? { action: 'allow', spend: { amount, currency } } : { action: 'allow', pass: true };
  }

  /** The person looked at the page and allowed the pay button of a purchase: that purchase is made now, and not once more. */
  #buyAllowed(session: Session, ctx: GodCallContext, call: ApprovalCall, { purchase, costs }: NonNullable<Extract<StepJudgement['verdict'], { do: 'park' }>['buys']>): GodJudgement {
    const approved = this.#approvedFor(session, ctx.threadId);
    if (approved?.[1] === purchase) return this.#buyApproved(session, ctx, call, [approved[0], { ...approved[1], amount: costs }], approved[1]);
    const pass = this.#openPass(session, purchase);
    session.passes = session.passes.filter((p) => p !== pass);
    // What the page asks for on top of the sum that was counted.
    const more = costs - purchase.amount;
    const added = more > 0 ? this.#count(session, ctx.threadId, more, stepText(call), keptOf(cents(costs), purchase.currency)) : null;
    session.buying.set(callKey(ctx.runId, ctx.toolCallId), { entryIds: [...ids(pass?.entryId), ...ids(added)], payment: this.#paymentFor(purchase, costs) });
    return { action: 'allow', pass: true };
  }

  #refuse(session: Session, ctx: GodCallContext, call: ApprovalCall, floor: GodFloor): GodJudgement {
    // The tool's name only: never its input.
    this.#audit(session, `refused: ${floor} (${call.tool.slice(0, 120)})`);
    this.#add(session, ctx.threadId, { kind: 'refused', text: stepText(call), why: floor });
    return { action: 'refuse', floor, note: 'Majarra never does this, in God mode either. Go on without it.' };
  }

  #sendBack(session: Session, ctx: GodCallContext, call: ApprovalCall, note: string, fingerprint: string | null): GodJudgement {
    const item = this.#itemKey(ctx.threadId);
    const count = (session.sentBack.get(item) ?? 0) + 1;
    if (count >= SEND_BACKS_MAX) {
      session.sentBack.delete(item);
      return this.#park(session, ctx, call, 'step', note, fingerprint);
    }
    session.sentBack.set(item, count);
    this.#add(session, ctx.threadId, { kind: 'sent_back', text: stepText(call), why: note });
    return { action: 'send_back', note: note.slice(0, NOTE_MAX) };
  }

  #park(session: Session, ctx: GodCallContext, call: ApprovalCall, kind: ParkedKind, why: string, fingerprint: string | null): GodJudgement {
    const before = fingerprint === null ? undefined : this.#o.store?.parkedBefore(session.data.id, fingerprint);
    if (before !== undefined && before !== null && before !== 'allow') return { action: 'park', note: ANSWERED[before] };
    if (before === undefined) this.#parked(session, ctx.threadId, { text: stepText(call), why, parked: kind, ...(fingerprint !== null && { fingerprint }) });
    return { action: 'park', note: waits(why).slice(0, NOTE_MAX) };
  }

  #parked(session: Session, threadId: string | null, entry: Omit<NewGodEntry, 'sessionId' | 'threadId' | 'kind' | 'itemPosition'>): void {
    const added = this.#add(session, threadId, { ...entry, kind: 'parked' });
    if (added === undefined) return;
    this.#o.onParked?.(added);
    this.#o.onChange?.();
  }

  /** The session ended, or the run did, while the step was judged. */
  #stopped(ctx: GodCallContext, call: ApprovalCall, hold: GodHold | undefined): GodJudgement | Promise<GodJudgement> {
    // The person may have turned it on again meanwhile: then that session judges the step.
    return ctx.signal.aborted ? { action: 'send_back', note: STOPPED } : this.judge(ctx, call, hold);
  }

  /**
   * No session covers the call. A run that a session covered until its time, its job or the kill
   * switch ended it starts no further step and raises no card: the rest waits for the person.
   */
  #overFor(ctx: GodCallContext): GodJudgement {
    const cut = this.#gone.some(
      ({ data, at }) => data.ended !== 'person' && at >= ctx.startedAt && Date.parse(data.startedAt) <= at && this.#inScope(data, ctx.threadId, ctx.botId),
    );
    return cut && !this.#byRoutine(ctx.threadId, ctx.unattended) ? { action: 'send_back', note: OVER } : { action: 'off' };
  }

  // -------------------------------------------------------------- what it needs to know

  async #stepContext(session: Session, at: GodPlace | null, threadId: string): Promise<StepContext> {
    const { buttonAt, spotAt, places } = this.#o;
    const appsAt = session.data.target.kind === 'pc' ? null : ((await places?.of(threadId, THIS_PC).catch(() => null)) ?? null);
    const approved = this.#approvedFor(session, threadId)?.[1];
    return {
      appsAt,
      ...(buttonAt && { button: (target: string) => buttonAt(threadId, target) }),
      ...(spotAt && { spot: (call: ApprovalCall, spot: 'point' | 'focus') => spotAt(threadId, call, spot) }),
      place: at?.place ?? null,
      reader: at?.reader ?? { read: () => Promise.resolve({ problem: 'missing' }), real: () => Promise.resolve(null) },
      left: this.#leftCents(session) / 100,
      currency: session.data.currency,
      // One that may have been paid already gives way to what the person approved since.
      passes: session.passes.filter((pass) => pass.until > this.#now() && !(approved && this.#isBuying(session, this.#paymentFor(pass.sum)))).map((pass) => pass.sum),
      ...(approved && { approved }),
      paymentReady: this.#paymentReady(),
    };
  }

  async #copies(session: Session, at: GodPlace, { verdict }: StepJudgement, signal: AbortSignal): Promise<readonly GodSnapshotRef[] | null> {
    if (verdict.do !== 'snapshot' || this.#o.places === undefined) return null;
    const { id, target } = session.data;
    // A copy that is still being made when the session ends is left to finish by itself.
    const stopped = new Promise<null>((resolve) => signal.addEventListener('abort', () => resolve(null), { once: true }));
    const refs = await Promise.race([this.#o.places.copy(id, target, at.place, verdict.copies, signal).catch(() => null), stopped]);
    if (refs === null || target.kind === 'pc') return refs;
    // The record of a server's system is one for the whole session.
    const fresh = refs.filter((ref) => ref.of !== 'system' || !session.recorded);
    if (refs.some((ref) => ref.of === 'system')) session.recorded = true;
    return fresh;
  }

  #openPass(session: Session, paid?: OpenPurchase): Session['passes'][number] | undefined {
    const now = this.#now();
    return session.passes.find((pass) => pass.until > now && (paid === undefined || pass.sum === paid));
  }

  /** The approved purchase of the chat, or of one it works for, and whose it is. */
  #approvedFor(session: Session, threadId: string): readonly [string, ApprovedPurchase] | undefined {
    const now = this.#now();
    for (const [chat, { until, purchase }] of session.approved) {
      if (until > now && (chat === threadId || this.#o.family?.covers(chat, threadId) === true)) return [chat, purchase];
    }
    return undefined;
  }

  #leftCents(session: Session): number {
    return Math.max(0, cents(session.data.cap) - session.spentCents);
  }

  #readable(session: Session, call: ApprovalCall): { amount: number; currency: GodModeCurrency } | undefined {
    const spend = spendAmount(call.input);
    return spend !== null && (spend.currency === null || spend.currency === session.data.currency) ? { amount: spend.amount, currency: session.data.currency } : undefined;
  }

  /**
   * Counted and written down before it is made, so a crash in between never loses it. One in another
   * currency than the cap (the person approved it) is only written down. Returns the entry.
   */
  #count(session: Session, threadId: string, amount: number, text: string, fingerprint: string | null, currency: string = session.data.currency): string | null {
    const { cap, currency: capCurrency } = session.data;
    if (currency === capCurrency) {
      session.spentCents += cents(amount);
      this.#save(session, { spent: session.spentCents / 100 });
    }
    this.#audit(session, `purchase: ${amount} ${currency} of ${cap} ${capCurrency}`);
    const entry = this.#add(session, threadId, { kind: 'bought', text: `${amount} ${currency}: ${text}`, ...(fingerprint !== null && { fingerprint }) });
    if (entry !== undefined) session.counted.set(entry.id, threadId);
    this.#o.onChange?.();
    return entry?.id ?? null;
  }

  #payment({ amount, currency }: { readonly amount: number; readonly currency: string }, payees: readonly string[]): Payment {
    return { sums: [cents(amount)], currency, payees: payees.map(payeeOf).filter((one) => one !== ''), at: this.#now() };
  }

  /** The payment of a purchase in the browser, with what its page asked for. */
  #paymentFor(purchase: OpenPurchase, costs = purchase.amount): Payment {
    const payment = this.#payment(purchase, purchase.seller === undefined ? [] : [purchase.seller]);
    return { ...payment, sums: [...new Set([...payment.sums, cents(costs)])] };
  }

  /** The same payment is under way, or nobody knows how it ended, whichever tool or page made it. Of one from before a restart, only the sum is known. `since`: only one that began after this. */
  #isBuying(session: Session, payment: Payment, since = -Infinity): boolean {
    if (openPayments(session).some((one) => one.at > since && samePayment(one, payment))) return true;
    return since === -Infinity && payment.sums.some((sum) => this.#o.store?.isBuying(session.data.id, keptOf(sum, payment.currency), new Set(session.counted.keys())) === true);
  }

  /** This step would pay what may have been paid already. */
  #mayBeSecond(session: Session, ctx: GodCallContext, call: ApprovalCall, verdict: Extract<StepJudgement['verdict'], { do: 'go' }>): boolean {
    if (verdict.spend !== undefined) return this.#isBuying(session, this.#payment(verdict.spend, payeesOf(call.input)));
    if (verdict.pass) {
      const pass = this.#openPass(session, verdict.paid);
      return pass !== undefined && this.#isBuying(session, this.#paymentFor(pass.sum));
    }
    if (!verdict.approved) return false;
    // The person who said yes knew of every payment before that.
    const approved = this.#approvedFor(session, ctx.threadId);
    return approved !== undefined && this.#isBuying(session, this.#paymentFor(approved[1]), (session.approved.get(approved[0])?.until ?? 0) - GOD_PASS_MS);
  }

  #settleBuying(session: Session, key: string, ok: boolean): void {
    const purchase = session.buying.get(key);
    if (purchase === undefined) return;
    session.buying.delete(key);
    if (!ok && purchase.payment !== null) session.unknown.push(purchase.payment);
    const { store } = this.#o;
    if (store === undefined) return;
    for (const entryId of purchase.entryIds) {
      if (ok) store.bought(entryId);
      else for (const entry of store.loseSight(session.data.id, entryId)) this.#unsure(session, entry);
    }
  }

  #unsure(session: Session, bought: StoredGodEntry): void {
    this.#parked(session, bought.threadId, { text: `${MAYBE_BOUGHT} ${bought.text}`, why: 'It was being paid for when the run stopped, so Majarra does not try it again.', parked: 'payment' });
  }

  #paymentReady(): boolean {
    return this.#o.paymentReady?.() ?? false;
  }

  /** The step of the job the chat works on; without a job, the chat. */
  #itemKey(threadId: string): string {
    const item = this.#o.itemOf?.(threadId);
    return item ? `${item.jobId}:${String(item.position)}` : threadId;
  }

  #alone(session: Session): boolean {
    return this.#now() - session.attendedFrom >= GOD_MODE_ATTENDED_MINUTES * 60_000;
  }

  // -------------------------------------------------------------- cover

  #targetOf(threadId: string): GodModeTarget {
    return this.#o.targetOf?.(threadId) ?? THIS_PC;
  }

  #sessionFor(ctx: GodCallContext): Session | undefined {
    return ctx.unattended ? undefined : this.#covering(ctx.threadId, ctx.botId)[0];
  }

  /** The sessions that cover a chat, a chat's before a bot's. */
  #covering(threadId: string, botId: string | null): Session[] {
    this.sweep();
    if (this.#sessions.size === 0) return [];
    const found = [...this.#sessions.values()].filter(({ data }) => data.status === 'on' && this.#inScope(data, threadId, botId));
    if (found.length === 0 || this.#byRoutine(threadId, false)) return [];
    return found.sort((a, b) => Number(b.data.scope.kind === 'chat') - Number(a.data.scope.kind === 'chat'));
  }

  #inScope(data: GodSession, threadId: string, botId: string | null): boolean {
    if (!sameTarget(this.#targetOf(threadId), data.target)) return false;
    const { scope } = data;
    if (scope.kind === 'chat') return scope.threadId === threadId || this.#o.family?.covers(scope.threadId, threadId) === true;
    return botId === scope.botId || [threadId, ...(this.#o.family?.parentsOf(threadId) ?? [])].some((id) => this.#o.botOf?.(id) === scope.botId);
  }

  /** A routine started this work, in this chat or in one it works for. */
  #byRoutine(threadId: string, unattended: boolean): boolean {
    const { routineRuns, family } = this.#o;
    if (unattended) return true;
    if (routineRuns === undefined) return false;
    // A helper goes on after the run that started it, so there the latest run counts.
    return routineRuns(threadId, false) || (family?.parentsOf(threadId) ?? []).some((id) => routineRuns(id, true));
  }

  // -------------------------------------------------------------- records

  #audit(session: Session, summary: string): void {
    this.#o.audit?.({ ...where(session.data.scope), summary });
  }

  #save(session: Session, change: Partial<GodSession>): void {
    session.data = { ...session.data, ...change };
    this.#o.store?.save(session.data);
  }

  #add(session: Session, threadId: string | null, entry: Omit<NewGodEntry, 'sessionId' | 'threadId' | 'itemPosition'>): StoredGodEntry | undefined {
    const position = threadId === null ? null : (this.#o.itemOf?.(threadId)?.position ?? null);
    return this.#o.store?.add({ ...entry, sessionId: session.data.id, threadId, ...(position !== null && { itemPosition: position }) });
  }

  #end(key: string, by: GodModeEnd): boolean {
    const session = this.#sessions.get(key);
    if (!session) return false;
    this.#sessions.delete(key);
    const at = this.#now();
    // The window was over when it was over, however late that is seen.
    const over = by === 'window' && session.data.status === 'on' ? Math.min(at, Date.parse(session.data.endsAt)) : at;
    session.data = { ...session.data, status: 'ended', ended: ENDING[by], endedAt: iso(over), leftMs: null };
    session.over.abort();
    this.#gone.push({ data: session.data, at });
    if (this.#gone.length > GONE_MAX) this.#gone.shift();
    this.#audit(session, `off: ${END_WORDS[by]}`);
    if (!this.#saveEnd(session.data)) this.#unsaved.push(session.data);
    return true;
  }

  /** False when the end could not be written; a crash would then bring the session back, so `beat` tries again. */
  #saveEnd(data: GodSession): boolean {
    try {
      // A chat that was deleted took the row with it.
      if (this.#o.store?.get(data.id) !== undefined) this.#o.store.save(data);
      return true;
    } catch {
      return false;
    }
  }

  #view(session: Session): GodModeSessionView {
    const { id, target, status, scope, startedAt, endsAt, untilJobEnd, cap, currency } = session.data;
    return {
      id,
      target,
      status: status === 'paused' ? 'paused' : 'on',
      waiting: this.#o.store?.pending(id).length ?? 0,
      scope,
      startedAt,
      endsAt,
      untilJobEnd,
      cap,
      currency,
      // The person's own Allow once can take it past the cap.
      spent: Math.min(GOD_MODE_CAP_MAX, session.spentCents / 100),
    };
  }
}

const cents = (amount: number): number => Math.round(amount * 100);
const worksAlone = (engine: string | null): boolean => engine !== null && enginePolicy(engine)?.allowUnattended === true;

function fresh(data: GodSession): Session {
  return {
    data,
    spentCents: cents(data.spent),
    engaged: false,
    attendedFrom: Date.parse(data.startedAt),
    passes: [],
    approved: new Map(),
    buying: new Map(),
    unknown: [],
    counted: new Map(),
    sentBack: new Map(),
    recorded: false,
    over: new AbortController(),
  };
}

/** The copies that were kept still hold what the step changes, and the scripts are the ones that were read. */
function sameStep(kept: { readonly place: GodPlace | null; readonly found: StepJudgement }, at: GodPlace | null, found: StepJudgement): boolean {
  const shape = (place: GodPlace | null, j: StepJudgement): string =>
    JSON.stringify([place?.place.folder ?? null, j.verdict.do === 'snapshot' ? j.verdict.copies.map((c) => [c.of, [...c.paths].sort()]) : null, [...j.hashes].sort(([a], [b]) => (a < b ? -1 : 1))]);
  return shape(kept.place, kept.found) === shape(at, found);
}
