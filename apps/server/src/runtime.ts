import type { DatabaseSync } from 'node:sqlite';
import {
  AuditLog,
  BotBudget,
  BotStore,
  EngineRouter,
  Orchestrator,
  RoomCaps,
  RoutineRuns,
  RoutineScheduler,
  RoutineStore,
  SecretStore,
  ThreadStore,
  UsageLedger,
  combineCaps,
  createApiBotEngine,
  createRedactor,
  isProviderKey,
  openDatabase,
  providerPreset,
  runMigrations,
  type SecretCipher,
} from '@majarra/core';
import {
  OWN_SERVER_ENGINES,
  OWN_SERVER_PROTOCOL,
  OWN_SERVER_REPLY_MAX,
  type OwnServerEngine,
  type OwnServerRun,
  type OwnServerStatus,
  type RoutinePush,
} from '@majarra/shared';

/**
 * The server's Majarra (P10-B5): the desktop's own stores, orchestrator and routine scheduler, run
 * with no window. Its engines are the model APIs only (the person's own keys, or a model server on
 * this machine); Claude Code and Codex stay on the PC (ROADMAP R6), and no vendor CLI token is ever
 * read or sent here.
 */

export interface ServerRuntime {
  readonly db: DatabaseSync;
  status(version: string): OwnServerStatus;
  putKey(engine: OwnServerEngine, key: string): Promise<'ok' | 'KEY_SHAPE' | 'NO_KEY_NEEDED'>;
  deleteKey(engine: OwnServerEngine): boolean;
  pushRoutine(push: RoutinePush): { id: string };
  deleteRoutine(id: string): boolean;
  runNow(id: string): { runId: string } | null;
  runs(id: string): OwnServerRun[] | null;
  /** Resolves once every routine run in flight has settled (tests, shutdown). */
  idle(): Promise<void>;
  /** Fires what is due now (the scheduler also does this on its own timer). */
  tick(): void;
  close(): void;
}

export interface ServerRuntimeOptions {
  readonly dbFile: string;
  readonly cipher: SecretCipher;
  readonly fetch?: typeof globalThis.fetch;
  readonly now?: () => Date;
  /** False opens the stores without firing due routines (install and upgrade). Default true. */
  readonly schedule?: boolean;
}

const keyLabel = (engine: string): string => `api.${engine}.key`;

const needsKey = (engine: OwnServerEngine): boolean => providerPreset(engine)?.keyShape !== undefined;

interface RunRow {
  id: string;
  status: OwnServerRun['status'];
  error_code: string | null;
  started_at: string;
  ended_at: string | null;
}

export async function openServerRuntime(options: ServerRuntimeOptions): Promise<ServerRuntime> {
  const db = openDatabase(options.dbFile);
  try {
    runMigrations(db);
  } catch (error) {
    db.close();
    throw error;
  }
  const now = options.now ?? (() => new Date());
  const secrets = new SecretStore({ db, cipher: options.cipher, now });
  await secrets.open();
  const redactor = createRedactor(() => secrets.knownValues());
  const threads = new ThreadStore(db, { now, redactor });
  const bots = new BotStore(db, { now });
  const audit = new AuditLog({ db, redactor, now });
  const routines = new RoutineStore(db, { now });
  const routineRuns = new RoutineRuns({ db, now });
  const engines = Object.fromEntries(
    OWN_SERVER_ENGINES.map((id) => [
      id,
      createApiBotEngine(id, {
        apiKey: () => Promise.resolve(secrets.get(keyLabel(id))),
        // A server bot always names its model.
        model: () => '',
        ...(options.fetch !== undefined && { fetch: options.fetch }),
      }),
    ]),
  );
  // The routine and bot daily caps read the ledger's rollup, so every run that ends rolls its day up.
  const ledger = new UsageLedger({ db, now });
  try {
    ledger.refreshOnStart();
  } catch {
    // A failed rollup leaves caps reading yesterday's totals; the next run end rolls up again.
  }
  const orchestrator = new Orchestrator({
    db,
    threads,
    engine: new EngineRouter({ defaultEngine: 'ollama', engines }),
    onEvent: () => {},
    threadConfigFor: (threadId) => bots.threadConfig(threadId),
    onRunStarted: (run) => routineRuns.runStarted(run),
    onRunEnded: ({ runId }) => {
      try {
        ledger.runChanged(runId);
      } catch {
        // As at start: the next run end rolls the day up again.
      }
    },
    budget: new BotBudget({ db, now }),
    caps: combineCaps(new RoomCaps({ db, now }), routineRuns),
    workspaceDirs: [],
    redactor,
    audit,
  });
  const scheduler = new RoutineScheduler({ db, routines, runs: routineRuns, threads, orchestrator, audit, now });
  if (options.schedule !== false) scheduler.start();

  const lastReply = (runId: string): string | null => {
    const text = threads.lastReply(runId);
    return text === null ? null : redactor.text(text).slice(0, OWN_SERVER_REPLY_MAX);
  };
  const toRun = (row: RunRow): OwnServerRun => ({
    id: row.id,
    status: row.status,
    errorCode: row.error_code,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    reply: lastReply(row.id),
  });
  const runsOf = db.prepare(
    `SELECT r.id, r.status, r.error_code, r.started_at, r.ended_at FROM routine_run rr JOIN run r ON r.id = rr.run_id
     WHERE rr.routine_id = ? ORDER BY r.started_at DESC, r.rowid DESC LIMIT ?`,
  );
  const recentRuns = (routineId: string, limit: number): OwnServerRun[] =>
    (runsOf.all(routineId, limit) as unknown as RunRow[]).map(toRun);
  const lastRunOf = (routineId: string): OwnServerRun | null => {
    const row = (runsOf.all(routineId, 1) as unknown as RunRow[])[0];
    return row === undefined ? null : { ...toRun(row), reply: null };
  };

  return {
    db,
    status: (version) => ({
      version,
      protocol: OWN_SERVER_PROTOCOL,
      keys: OWN_SERVER_ENGINES.filter((id) => secrets.has(keyLabel(id))),
      routines: routines.list().map((routine) => {
        const bot = routine.botId === null ? null : bots.get(routine.botId);
        return {
          id: routine.id,
          name: routine.name,
          engine: bot?.engine ?? '',
          enabled: routine.enabled,
          nextRunAt: routine.nextRunAt,
          // The reply is left out: up to 200 routines of replies would pass the desktop's answer limit.
          lastRun: lastRunOf(routine.id),
        };
      }),
    }),
    putKey: async (engine, key) => {
      if (!needsKey(engine)) return 'NO_KEY_NEEDED';
      if (!isProviderKey(engine, key)) return 'KEY_SHAPE';
      await secrets.put(keyLabel(engine), key);
      return 'ok';
    },
    deleteKey: (engine) => secrets.delete(keyLabel(engine)),
    pushRoutine: (push) => {
      // Routines that name the same bot share it; a push updates its engine, model, role and budget.
      const key = push.bot.name.trim().normalize('NFC').toLowerCase();
      const existing = bots.list().find((b) => b.name.trim().normalize('NFC').toLowerCase() === key);
      const bot = existing
        ? bots.update(existing.id, {
            engine: push.bot.engine,
            model: push.bot.model,
            rolePrompt: push.bot.rolePrompt ?? '',
            budgetDaily: push.bot.budgetDaily ?? null,
          })
        : bots.create({
            name: push.bot.name,
            avatar: 'sky',
            engine: push.bot.engine,
            model: push.bot.model,
            ...(push.bot.rolePrompt !== undefined && { rolePrompt: push.bot.rolePrompt }),
            budgetDaily: push.bot.budgetDaily ?? null,
            // Nobody is at the server to answer a question: a step that would ask is refused.
            approvalLevel: 'ask_risky',
          });
      // A thread kept by a 'same' routine of this bot would go on with the old engine, model and role.
      if (existing) orchestrator.forgetBot(bot.id);
      try {
        const routine = routines.create({
          name: push.routine.name,
          botId: bot.id,
          prompt: push.routine.prompt,
          schedule: push.routine.schedule,
          ...(push.routine.timezone !== undefined && { timezone: push.routine.timezone }),
          ...(push.routine.enabled !== undefined && { enabled: push.routine.enabled }),
          ...(push.routine.capDaily !== undefined && { capDaily: push.routine.capDaily }),
          ...(push.routine.catchUp !== undefined && { catchUp: push.routine.catchUp }),
          ...(push.routine.threadMode !== undefined && { threadMode: push.routine.threadMode }),
        });
        scheduler.tick();
        return { id: routine.id };
      } catch (error) {
        if (existing) bots.update(existing.id, {
            engine: existing.engine,
            model: existing.model,
            rolePrompt: existing.rolePrompt,
            budgetDaily: existing.budgetDaily,
          });
        else bots.delete(bot.id);
        throw error;
      }
    },
    deleteRoutine: (id) => {
      const routine = routines.get(id);
      if (!routine) return false;
      routines.delete(id);
      scheduler.tick();
      if (routine.botId !== null && routines.list().every((r) => r.botId !== routine.botId)) {
        try {
          bots.delete(routine.botId);
        } catch {
          // Already gone.
        }
      }
      return true;
    },
    runNow: (id) => {
      if (!routines.get(id)) return null;
      return { runId: scheduler.runNow(id).runId };
    },
    runs: (id) => (routines.get(id) ? recentRuns(id, 20) : null),
    idle: () => scheduler.idle(),
    tick: () => scheduler.tick(),
    close: () => {
      scheduler.stop();
      // As at app quit: live runs are marked cancelled before the database closes.
      orchestrator.abortAll();
      db.close();
    },
  };
}
