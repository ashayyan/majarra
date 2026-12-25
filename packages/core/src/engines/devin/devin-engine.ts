import {
  engineInputSchema,
  type EngineDetectResult,
  type EngineErrorCode,
  type EngineEvent,
  type EngineEventBody,
  type EngineInput,
} from '@majarra/shared';
import { LiveThreads, threadsOf } from '../live-threads.js';
import { withoutPictures } from '../pictures.js';
import { buildRecoveryPrompt } from '../recovery-prompt.js';
import { EngineInputError, type EngineAdapter, type EngineRunRequest } from '../types.js';

/**
 * Devin as a bot engine (owner, 2026-12-17: "make sure Devin can be connected like Claude or
 * Codex"). Devin works in its own machine on Cognition's servers, so this engine drives it through
 * Cognition's documented Devin API v3 (docs.devin.ai/api-reference, read 2026-12-17) with the
 * person's own personal access token (`cog_…`, Settings > Devin API > PATs in Devin):
 *
 * - `GET /v3/self` names the organization the token's sessions go to;
 * - a thread's first turn creates a session (`POST /v3/organizations/{org}/sessions`) with the
 *   prompt; later turns send a message to the same session (`POST …/sessions/{id}/messages`);
 * - the engine polls the session (`GET …/sessions/{id}`) and its messages (`GET …/messages`) and
 *   streams Devin's own messages into the chat as text; Devin's status ends the turn: waiting for
 *   the person, finished, or suspended ends it as done, an error or a used-up plan as an error;
 * - Stop ends the session (`DELETE …/sessions/{id}`), which Devin cannot resume;
 * - cost: the session's `acus_consumed`, the turn's share reported in ACUs (never as dollars),
 *   since Devin bills by its own units.
 *
 * Devin gets none of Majarra's tools: what it does, it does in its own machine, under its own
 * settings, and its messages are outside data shown as text. The token goes only to
 * api.devin.ai, never through a redirect, and never into a log, an event or the model.
 */

export const DEVIN_API_BASE = 'https://api.devin.ai';
/** A Devin personal access token or service user credential: `cog_` and its secret. */
export const DEVIN_KEY_SHAPE = /^cog_[A-Za-z0-9_-]{20,300}$/;

export function isDevinKey(text: string): boolean {
  return DEVIN_KEY_SHAPE.test(text);
}

/** What a check of the saved token found, as Settings shows it. */
export type DevinHealth = 'ready' | 'no_key' | 'key_refused' | 'no_org' | 'unreachable';

export interface DevinEngineOptions {
  /** The engine id runs and usage rows carry. Default `devin`. */
  readonly id?: string;
  /** The token from the vault, or null when none is saved. */
  readonly apiKey: () => Promise<string | null>;
  /** Injected in tests to replay documented responses. */
  readonly fetch?: typeof globalThis.fetch;
  /** Time between two looks at the session. Default 3 s. */
  readonly pollMs?: number;
  /** Waits; injected in tests. Resolves early when the signal aborts. */
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** A turn that runs longer than this ends with an error; the session keeps working. Default 2 h. */
  readonly maxTurnMs?: number;
  /** Clock; injected in tests. */
  readonly now?: () => number;
}

const REQUEST_MS = 20_000;
const CHECK_MS = 8_000;
const TERMINATE_MS = 5_000;
const DEFAULT_POLL_MS = 3_000;
const MAX_POLL_MS = 30_000;
const DEFAULT_MAX_TURN_MS = 2 * 60 * 60_000;
/** A turn accepts "waiting for you" only once Devin has worked on it, or after this long. */
const PICKUP_GRACE_MS = 2 * 60_000;
const MAX_FAILURES = 5;
const MESSAGE_MAX = 64_000;
const PAGE = 100;
const MAX_PAGES = 20;
const SEEN_MAX = 5_000;
const ERROR_TEXT_MAX = 300;
const ORG_ID = /^org-[A-Za-z0-9_-]{1,100}$/;
const SESSION_ID = /^devin-[A-Za-z0-9_-]{1,100}$/;

/** Devin's status_detail values that mean the plan or a limit stopped the session. */
const LIMIT_DETAILS = new Set([
  'usage_limit_exceeded',
  'out_of_credits',
  'out_of_quota',
  'no_quota_allocation',
  'payment_declined',
  'org_usage_limit_exceeded',
  'user_usage_limit_exceeded',
  'total_session_limit_exceeded',
  'contract_expired',
]);

interface Session {
  readonly devinId: string;
  readonly orgId: string;
  /** The session's page in Devin's web app, when it is one of Devin's own https addresses. */
  readonly url: string | null;
  readonly fingerprint: string;
  /** The last cursor Devin gave for the message list, to read on from. */
  cursor: string | null;
  /** Devin's message ids already shown in the chat. */
  readonly seen: Set<string>;
}

interface Run {
  readonly threadId: string;
  /** P7-B1: notes the person sent while Devin works, passed on to the session as messages. */
  readonly notes: string[];
}

interface SessionState {
  readonly status: string;
  readonly detail: string | null;
  readonly acus: number;
}

class DevinError extends Error {
  constructor(
    readonly code: EngineErrorCode,
    message: string,
    readonly retryable: boolean,
    readonly status = 0,
  ) {
    super(message);
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const cut = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}…` : text);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

/** Devin's own session page, or null: https on devin.ai only, so a reply can never plant a link here. */
export function devinSessionUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 500) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '') return null;
  if (url.hostname !== 'devin.ai' && !url.hostname.endsWith('.devin.ai')) return null;
  return url.toString();
}

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done(): void {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });
}

function httpError(status: number, detail: string): DevinError {
  const tail = detail === '' ? '' : `: ${cut(detail, ERROR_TEXT_MAX)}`;
  if (status === 401 || status === 403) return new DevinError('AUTH_REQUIRED', `Devin refused the token (${String(status)})${tail}`, false, status);
  if (status === 429) return new DevinError('RATE_LIMITED', `Devin is rate limiting (${String(status)})${tail}`, true, status);
  if (status >= 500) return new DevinError('NETWORK', `Devin failed (${String(status)})${tail}`, true, status);
  return new DevinError('UNKNOWN', `Devin answered ${String(status)}${tail}`, false, status);
}

/** The words of an RFC 9457 problem body, if it has some. */
function problemDetail(body: string): string {
  try {
    const parsed: unknown = JSON.parse(body);
    if (isObject(parsed)) {
      const words = [parsed['title'], parsed['detail']].filter((w): w is string => typeof w === 'string' && w !== '');
      return words.join(': ');
    }
  } catch {
    // Not JSON: no words from it.
  }
  return '';
}

function stateOf(body: unknown): SessionState {
  if (!isObject(body) || typeof body['status'] !== 'string') throw new DevinError('INVALID_OUTPUT', 'Devin sent a session without a status', true);
  const detail = body['status_detail'];
  return { status: body['status'], detail: typeof detail === 'string' ? detail : null, acus: num(body['acus_consumed']) };
}

export class DevinEngine implements EngineAdapter {
  readonly id: string;
  readonly #apiKey: () => Promise<string | null>;
  readonly #fetch: typeof globalThis.fetch;
  readonly #pollMs: number;
  readonly #sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly #maxTurnMs: number;
  readonly #now: () => number;
  readonly #sessions = new Map<string, Session>();
  readonly #busy = new LiveThreads();
  readonly #runs = new Map<string, Run>();
  readonly #controllers = new Set<AbortController>();

  constructor(options: DevinEngineOptions) {
    this.id = options.id ?? 'devin';
    this.#apiKey = options.apiKey;
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#pollMs = options.pollMs ?? DEFAULT_POLL_MS;
    this.#sleep = options.sleep ?? defaultSleep;
    this.#maxTurnMs = options.maxTurnMs ?? DEFAULT_MAX_TURN_MS;
    this.#now = options.now ?? Date.now;
  }

  async #key(): Promise<string | null> {
    try {
      return await this.#apiKey();
    } catch {
      return null;
    }
  }

  async detect(): Promise<EngineDetectResult> {
    return { state: (await this.#key()) === null ? 'signed_out' : 'ready' };
  }

  /** For Settings: reads who the token is (`GET /v3/self`), which starts nothing and costs nothing. */
  async check(): Promise<DevinHealth> {
    const key = await this.#key();
    if (key === null) return 'no_key';
    try {
      const org = await this.#org(key, AbortSignal.timeout(CHECK_MS));
      return org === null ? 'no_org' : 'ready';
    } catch (error) {
      if (error instanceof DevinError && (error.status === 401 || error.status === 403)) return 'key_refused';
      return 'unreachable';
    }
  }

  async send(runId: string, input: EngineInput): Promise<void> {
    const parsed = engineInputSchema.safeParse(input);
    if (!parsed.success) throw new EngineInputError('INVALID_INPUT', 'Input does not match the schema');
    const run = this.#runs.get(runId);
    if (!run) throw new EngineInputError('UNKNOWN_RUN', 'No live run with that id');
    // Devin asks for approvals in its own app, never here.
    if (parsed.data.type === 'approval_decision') throw new EngineInputError('NOT_WAITING', 'Devin does not wait on approvals here');
    run.notes.push(parsed.data.text);
    return Promise.resolve();
  }

  /** Only Majarra's link to the session goes: the session itself stays in the person's Devin account. */
  async forgetThread(threadId: string): Promise<void> {
    await this.#busy.ended(threadId);
    for (const id of threadsOf(threadId, this.#sessions.keys())) this.#sessions.delete(id);
  }

  async closeAll(): Promise<void> {
    for (const controller of this.#controllers) controller.abort();
    this.#sessions.clear();
    return Promise.resolve();
  }

  async #call(key: string, method: string, path: string, signal: AbortSignal, body?: unknown): Promise<unknown> {
    const res = await this.#fetch(`${DEVIN_API_BASE}${path}`, {
      method,
      headers: { authorization: `Bearer ${key}`, accept: 'application/json', ...(body !== undefined && { 'content-type': 'application/json' }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
      // One request never hangs a turn: it gives up after REQUEST_MS and the poll tries again.
      signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_MS)]),
      redirect: 'error',
    });
    const text = await res.text().catch(() => '');
    if (!res.ok) throw httpError(res.status, problemDetail(text));
    try {
      return text === '' ? null : (JSON.parse(text) as unknown);
    } catch {
      throw new DevinError('INVALID_OUTPUT', 'Devin sent something that is not JSON', true);
    }
  }

  /** The organization the token's sessions go to, or null when it names none. */
  async #org(key: string, signal: AbortSignal): Promise<string | null> {
    const self = await this.#call(key, 'GET', '/v3/self', signal);
    if (!isObject(self)) return null;
    for (const field of ['devin_sessions_org_id', 'org_id', 'primary_billing_org_id']) {
      const value = self[field];
      if (typeof value === 'string' && ORG_ID.test(value)) return value;
    }
    return null;
  }

  async *start(request: EngineRunRequest, signal: AbortSignal): AsyncGenerator<EngineEvent> {
    let seq = 0;
    const stamp = (body: EngineEventBody): EngineEvent => ({ ...body, runId: request.runId, seq: seq++ }) as EngineEvent;
    if (signal.aborted) {
      yield stamp({ type: 'result', status: 'cancelled' });
      return;
    }
    if (this.#runs.has(request.runId)) throw new EngineInputError('DUPLICATE_RUN', 'A run with that id is live');
    if (this.#busy.has(request.threadId)) throw new EngineInputError('BUSY', 'A turn is already running on that thread');

    const run: Run = { threadId: request.threadId, notes: [] };
    const controller = new AbortController();
    const onAbort = (): void => controller.abort();
    signal.addEventListener('abort', onAbort, { once: true });
    this.#controllers.add(controller);
    this.#busy.add(request.threadId);
    this.#runs.set(request.runId, run);
    const aborted = (): boolean => controller.signal.aborted;
    const fail = (error: unknown): EngineEvent => {
      if (error instanceof DevinError) return stamp({ type: 'error', code: error.code, message: error.message, retryable: error.retryable });
      return stamp({ type: 'error', code: 'NETWORK', message: 'Could not reach Devin', retryable: true });
    };
    let session: Session | null = null;
    try {
      const key = await this.#key();
      if (key === null) {
        yield stamp({ type: 'error', code: 'AUTH_REQUIRED', message: 'No Devin token is saved', retryable: false });
        return;
      }
      const instructions = request.instructions !== undefined && request.instructions.length > 0 ? request.instructions : '';
      const fingerprint = JSON.stringify([instructions]);
      const warm = this.#sessions.get(request.threadId);
      // P3-Q1: another engine answered since, or the bot changed: a new session from the history.
      if (warm && (warm.fingerprint !== fingerprint || request.fresh === true)) this.#sessions.delete(request.threadId);

      let acusAtStart = 0;
      let opened = false;
      try {
        const reuse = this.#sessions.get(request.threadId);
        if (reuse) {
          try {
            acusAtStart = stateOf(await this.#call(key, 'POST', this.#path(reuse, '/messages'), controller.signal, { message: withoutPictures(request.prompt, request.pictures ?? []) })).acus;
            session = reuse;
          } catch (error) {
            // A session that ended (Devin answers 409 or 410, or no longer knows it) starts over.
            if (!(error instanceof DevinError) || ![404, 409, 410].includes(error.status)) throw error;
            this.#sessions.delete(request.threadId);
          }
        }
        if (session === null) {
          const org = await this.#org(key, controller.signal);
          if (org === null) {
            yield stamp({ type: 'error', code: 'AUTH_REQUIRED', message: 'The Devin token belongs to no organization that can run sessions', retryable: false });
            return;
          }
          const created = await this.#call(key, 'POST', `/v3/organizations/${org}/sessions`, controller.signal, {
            prompt: this.#firstPrompt(request, instructions),
          });
          if (!isObject(created) || typeof created['session_id'] !== 'string' || !SESSION_ID.test(created['session_id'])) {
            throw new DevinError('INVALID_OUTPUT', 'Devin sent no session id', false);
          }
          acusAtStart = stateOf(created).acus;
          session = { devinId: created['session_id'], orgId: org, url: devinSessionUrl(created['url']), fingerprint, cursor: null, seen: new Set() };
          this.#sessions.set(request.threadId, session);
          opened = true;
        }
      } catch (error) {
        if (aborted()) {
          yield stamp({ type: 'result', status: 'cancelled' });
          return;
        }
        yield fail(error);
        return;
      }

      // The session's own page, so the person can follow Devin's machine and answer it there.
      let linked = false;
      if (opened && session.url !== null) {
        yield stamp({ type: 'text_delta', text: `${session.url}\n\n` });
        linked = true;
      }

      const startedAt = this.#now();
      let wrote = false;
      let worked = false;
      let failures = 0;
      let wait = this.#pollMs;
      let acus = acusAtStart;
      for (;;) {
        await this.#sleep(wait, controller.signal);
        if (aborted()) break;
        try {
          for (const note of run.notes.splice(0)) await this.#call(key, 'POST', this.#path(session, '/messages'), controller.signal, { message: note });
          const state = stateOf(await this.#call(key, 'GET', this.#path(session, ''), controller.signal));
          acus = Math.max(acus, state.acus);
          for (const text of await this.#newMessages(key, session, controller.signal)) {
            yield stamp({ type: 'text_delta', text: wrote ? `\n\n${text}` : text });
            wrote = true;
          }
          failures = 0;
          wait = this.#pollMs;
          if (state.status === 'running' && state.detail === 'working') worked = true;
          const end = this.#endOf(state, worked || wrote || this.#now() - startedAt > PICKUP_GRACE_MS);
          if (end === 'running') {
            if (this.#now() - startedAt > this.#maxTurnMs) {
              yield stamp({ type: 'usage', inputTokens: 0, outputTokens: 0, planUnits: { unit: 'acu', amount: Math.max(0, acus - acusAtStart) } });
              yield stamp({ type: 'error', code: 'UNKNOWN', message: 'Devin is still working on this session; follow it in Devin', retryable: false });
              return;
            }
            continue;
          }
          if (end === 'waiting_for_approval' && !linked && session.url !== null) {
            yield stamp({ type: 'text_delta', text: `${wrote ? '\n\n' : ''}${session.url}` });
          }
          yield stamp({ type: 'usage', inputTokens: 0, outputTokens: 0, planUnits: { unit: 'acu', amount: Math.max(0, acus - acusAtStart) } });
          if (end instanceof DevinError) {
            this.#sessions.delete(request.threadId);
            yield fail(end);
            return;
          }
          if (end === 'ended') this.#sessions.delete(request.threadId);
          yield stamp({ type: 'result', status: 'completed' });
          return;
        } catch (error) {
          if (aborted()) break;
          if (error instanceof DevinError && error.status === 429) {
            wait = Math.min(wait * 2, MAX_POLL_MS);
            continue;
          }
          failures += 1;
          if (error instanceof DevinError && !error.retryable) {
            yield fail(error);
            return;
          }
          if (failures >= MAX_FAILURES) {
            yield fail(error);
            return;
          }
        }
      }
      // Stop: the session ends in Devin too, so it stops working and spending.
      this.#sessions.delete(request.threadId);
      this.#terminate(key, session);
      yield stamp({ type: 'result', status: 'cancelled' });
    } finally {
      signal.removeEventListener('abort', onAbort);
      this.#controllers.delete(controller);
      this.#busy.delete(request.threadId);
      this.#runs.delete(request.runId);
    }
  }

  #path(session: Session, rest: string): string {
    return `/v3/organizations/${session.orgId}/sessions/${session.devinId}${rest}`;
  }

  #firstPrompt(request: EngineRunRequest, instructions: string): string {
    let body: string;
    try {
      body = request.recoveryPrompt ? request.recoveryPrompt(request.prompt) : buildRecoveryPrompt(request.history ?? [], request.prompt);
    } catch {
      body = buildRecoveryPrompt(request.history ?? [], request.prompt);
    }
    const words = withoutPictures(body, request.pictures ?? []);
    return instructions === '' ? words : `${instructions}\n\n${words}`;
  }

  /**
   * Where the turn stands from the session's status: still running, done (the session waits for
   * the person or finished), ended (it will not take another message), or an error.
   */
  #endOf(state: SessionState, pickedUp: boolean): 'running' | 'done' | 'ended' | 'waiting_for_approval' | DevinError {
    const { status, detail } = state;
    if (status === 'error' || detail === 'error') return new DevinError('ENGINE_CRASHED', 'The Devin session ended with an error', false);
    if (detail !== null && LIMIT_DETAILS.has(detail)) return new DevinError('RATE_LIMITED', `Devin stopped the session: ${detail.replace(/_/g, ' ')}`, false);
    if (status === 'exit') return 'ended';
    if (status === 'suspended') return 'done';
    if (!pickedUp) return 'running';
    if (detail === 'waiting_for_approval') return 'waiting_for_approval';
    if (detail === 'waiting_for_user' || detail === 'finished') return 'done';
    return 'running';
  }

  /** Devin's messages not shown yet, oldest first. The person's own are skipped. */
  async #newMessages(key: string, session: Session, signal: AbortSignal): Promise<string[]> {
    const out: string[] = [];
    let after = session.cursor;
    for (let page = 0; page < MAX_PAGES; page++) {
      const query = new URLSearchParams({ first: String(PAGE) });
      if (after !== null) query.set('after', after);
      const body = await this.#call(key, 'GET', this.#path(session, `/messages?${query.toString()}`), signal);
      if (!isObject(body) || !Array.isArray(body['items'])) throw new DevinError('INVALID_OUTPUT', 'Devin sent no message list', true);
      for (const item of body['items']) {
        if (!isObject(item) || typeof item['event_id'] !== 'string' || typeof item['message'] !== 'string') continue;
        if (session.seen.has(item['event_id'])) continue;
        if (session.seen.size >= SEEN_MAX) session.seen.clear();
        session.seen.add(item['event_id']);
        if (item['source'] !== 'devin' || item['message'].trim() === '') continue;
        out.push(cut(item['message'], MESSAGE_MAX));
      }
      const end = body['end_cursor'];
      if (typeof end === 'string' && end !== '' && end.length <= 500) {
        after = end;
        session.cursor = end;
      }
      if (body['has_next_page'] !== true || typeof end !== 'string') break;
    }
    return out;
  }

  /** Ends the session in Devin, without holding up the cancel. */
  #terminate(key: string, session: Session): void {
    void this.#call(key, 'DELETE', this.#path(session, ''), AbortSignal.timeout(TERMINATE_MS)).catch(() => undefined);
  }
}
