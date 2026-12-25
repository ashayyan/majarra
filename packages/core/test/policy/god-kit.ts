/** God mode with a real database and store, and a job folder, copies and a clock held in memory. */
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { GOD_MODE_PHRASE, type GodModeTarget } from '@majarra/shared';
import type { ApprovalCall } from '../../src/policy/approval-policy.js';
import type { Keep } from '../../src/policy/command-judge.js';
import { GodMode, type GodCallContext, type GodHold, type GodModeAuditEntry, type GodModeEnableInput, type GodModeOptions } from '../../src/policy/god-mode.js';
import type { GodPlaces } from '../../src/policy/god-places.js';
import { GodStore, type StoredGodEntry } from '../../src/policy/god-store.js';
import { BotStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { ChatFamily } from '../../src/team/family.js';
import { createRedactor } from '../../src/secrets/redact.js';
import { readerOf, server } from './judge-places.js';

export const MACHINE = '44444444-4444-4444-8444-444444444444';
export const MINUTE = 60_000;
export const START = Date.UTC(2026, 11, 24, 10, 0, 0);
const KEY = new Uint8Array(32).fill(7);
const AT = new Date(START).toISOString();

export const call = (tool: string, input: unknown): ApprovalCall => ({ tool, engineRisk: 'high', input });
export const bash = (command: string): ApprovalCall => call('Bash', { command });
export const pay = (amount: number, currency = 'SAR'): ApprovalCall => call('mcp__majarra__shop__checkout', { amount, currency });

export class GodKit {
  readonly threads: ThreadStore;
  readonly bots: BotStore;
  readonly store: GodStore;
  readonly audit: GodModeAuditEntry[] = [];
  readonly parked: StoredGodEntry[] = [];
  /** The scripts of the job folder, by whole path. */
  readonly files: Record<string, string> = {};
  readonly copied: Keep[][] = [];
  /** What making a copy does; by default it works at once. */
  copying: (signal: AbortSignal) => Promise<'kept' | 'failed'> = () => Promise.resolve('kept');
  /** Chat → where it works; this PC when it is not named. */
  readonly targets = new Map<string, GodModeTarget>();
  now = START;
  god: GodMode;
  #calls = 0;

  constructor(
    readonly extra: Partial<GodModeOptions> = {},
    readonly db: DatabaseSync = openDatabase(':memory:'),
  ) {
    runMigrations(this.db);
    this.threads = new ThreadStore(this.db);
    this.bots = new BotStore(this.db);
    this.store = new GodStore({ db: this.db, key: KEY, redactor: createRedactor(() => []), now: () => new Date(this.now) });
    this.god = this.start();
  }

  /** A God mode over the same store, as after a restart of the app. */
  start(extra: Partial<GodModeOptions> = {}): GodMode {
    this.god = new GodMode({
      now: () => this.now,
      audit: (e) => this.audit.push(e),
      paymentReady: () => true,
      store: this.store,
      places: this.#places(),
      family: new ChatFamily(this.db),
      targetOf: (id) => this.targets.get(id) ?? { kind: 'pc' },
      buttonAt: (_id, target) => Promise.resolve({ label: target.replace(/^#/, ''), type: 'button', action: '', method: '', card: false }),
      runsPrograms: (id) => (id === MACHINE ? true : null),
      routineRuns: (id, last) =>
        this.db.prepare(`SELECT 1 FROM routine_run rr JOIN run r ON r.id = rr.run_id WHERE r.thread_id = ? ${last ? '' : "AND r.status = 'running'"}`).get(id) !== undefined,
      onParked: (e) => this.parked.push(e),
      bootId: 'boot-1',
      appVersion: '1.0.0',
      ...this.extra,
      ...extra,
    });
    return this.god;
  }

  #places(): GodPlaces {
    return {
      of: () => Promise.resolve({ place: server, reader: readerOf(this.files) }),
      copy: async (_id, _target, _place, copies, signal) => {
        this.copied.push([...copies]);
        if ((await this.copying(signal)) === 'failed') return null;
        return copies.map((c) => ({ id: randomUUID(), of: c.of, path: c.paths[0] ?? server.folder, kept: 'copy-1' }));
      },
    };
  }

  chat(title = 'chat'): string {
    return this.threads.create({ title }).id;
  }

  bot(name: string): { id: string; threadId: string } {
    const { id } = this.bots.create({ name, avatar: 'sky' });
    return { id, threadId: this.threads.create({ title: name, botId: id }).id };
  }

  run(threadId: string, engine = 'claude', status = 'running'): string {
    const id = randomUUID();
    this.db.prepare('INSERT INTO run (id, thread_id, engine, status, started_at) VALUES (?, ?, ?, ?, ?)').run(id, threadId, engine, status, AT);
    return id;
  }

  /** `child` works for `parent` as a helper. */
  helper(parent: string, child: string): void {
    this.db
      .prepare(
        `INSERT INTO delegate_task (id, parent_thread_id, child_thread_id, run_id, parent_run_id, title, status, created_at, updated_at)
         VALUES (?, ?, ?, NULL, NULL, 'x', 'running', ?, ?)`,
      )
      .run(randomUUID(), parent, child, AT, AT);
  }

  /** `child` is a role of a team that `parent` started. */
  role(parent: string, child: string): void {
    const team = randomUUID();
    this.db.prepare("INSERT INTO model_team_run (id, thread_id, status, started_at) VALUES (?, ?, 'running', ?)").run(team, parent, AT);
    this.db
      .prepare("INSERT INTO model_team_role_run (team_run_id, position, stage, role_json, thread_id, estimate_json, status, state) VALUES (?, 0, 0, '{}', ?, '{}', 'running', 'working')")
      .run(team, child);
  }

  on(threadId: string, over: Partial<GodModeEnableInput> = {}): string {
    const said = this.god.enable({ scope: { kind: 'chat', threadId }, minutes: 60, untilJobEnd: false, cap: 100, currency: 'SAR', phrase: GOD_MODE_PHRASE, ...over });
    if (said !== 'ok') throw new Error(said);
    const session = this.god.state().sessions.at(-1);
    if (session === undefined) throw new Error('no session');
    return session.id;
  }

  ctx(threadId: string, over: Partial<GodCallContext> = {}): GodCallContext {
    return { threadId, botId: null, runId: 'run', toolCallId: `call-${String(++this.#calls)}`, engine: 'claude', unattended: false, startedAt: START, signal: new AbortController().signal, ...over };
  }

  judge(threadId: string, c: ApprovalCall, over: Partial<GodCallContext> = {}, hold?: GodHold) {
    return this.god.judge(this.ctx(threadId, over), c, hold);
  }

  async says(threadId: string, c: ApprovalCall, over: Partial<GodCallContext> = {}): Promise<string> {
    return (await this.judge(threadId, c, over)).action;
  }

  entries(sessionId: string): StoredGodEntry[] {
    return this.store.entries(sessionId, 100);
  }
}
