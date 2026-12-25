import { mkdirSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import {
  AuditLog,
  ClaudeAdapter,
  ThreadBusyError,
  createCodexBotEngine,
  resolveClaudeCommand,
  systemResolveDeps,
  type EngineAdapter,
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
  openMigrated,
  providerPreset,
  withoutPastedSecrets,
  type Paused,
  type SecretCipher,
} from '@majarra/core';
import {
  OWN_SERVER_ENGINES,
  OWN_SERVER_PROTOCOL,
  OWN_SERVER_REPLY_MAX,
  PHONE_CHATS_MAX,
  PHONE_MESSAGES_MAX,
  type OwnServerEngine,
  type PhoneBot,
  type PhoneChat,
  type PhoneChatSummary,
  type OwnServerRun,
  type OwnServerStatus,
  type RoutinePush,
} from '@majarra/shared';

/**
 * The server's Majarra (P10-B5): the desktop's own stores, orchestrator and routine scheduler, run
 * with no window. Its engines are the model APIs (the person's own keys, or a model server on this
 * machine) and, since 2026-12-19, Claude Code and Codex when the person installed and signed in to
 * them on this server themselves: their own sign-in, on this machine. No vendor CLI token is ever
 * read, copied or sent anywhere by Majarra. Routines pushed from the desktop stay on model APIs.
 */

/** Engines a bot made on the server (not pushed from the desktop) may use besides the model APIs. */
export const SERVER_CLI_ENGINES = Object.freeze(['claude', 'codex'] as const);
/** The server's CLI bots read files in their folder; acting tools wait for approvals on the phone (later). */
const SERVER_CLAUDE_TOOLS: readonly string[] = ['Read', 'Glob', 'Grep'];

export interface ServerRuntime {
  readonly db: DatabaseSync;
  /** What was paused because the data was put back from a copy; null on an ordinary start. */
  readonly paused: Paused | null;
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
  /** Phone chats (2026-12-19). */
  bots(): PhoneBot[];
  chats(): PhoneChatSummary[];
  chat(id: string): PhoneChat | null;
  /** Null: no such bot. Throws ThreadBusyError while the chat is still answering. */
  startChat(botId: string, text: string): { chatId: string; runId: string } | null;
  sendChat(chatId: string, text: string): { runId: string } | null;
  /** A bot made on the server itself (`majarra-server bot`), for chats from the phone. */
  addBot(input: { name: string; engine: string; model?: string; rolePrompt?: string }): PhoneBot;
}

export interface ServerRuntimeOptions {
  readonly dbFile: string;
  readonly cipher: SecretCipher;
  readonly fetch?: typeof globalThis.fetch;
  readonly now?: () => Date;
  /** False opens the stores without firing due routines (install and upgrade). Default true. */
  readonly schedule?: boolean;
  /**
   * The folder the server's Claude Code and Codex work in. Without it those engines are left out
   * (tests); with it they start the CLI the person installed and signed in to on this server.
   */
  readonly cliWorkDir?: string;
  /** Free bytes in a folder, for the copy kept before an update; tests pass their own. */
  readonly free?: (dir: string) => number;
  /** Tests pass their own CLI engines. */
  readonly cliEngines?: Readonly<Record<string, EngineAdapter>>;
}

function serverCliEngines(workDir: string): Record<string, EngineAdapter> {
  mkdirSync(workDir, { recursive: true, mode: 0o700 });
  const deps = systemResolveDeps();
  const claude = resolveClaudeCommand(deps);
  return {
    // Not found now: started by its plain name, so a CLI installed later is picked up on restart.
    claude: new ClaudeAdapter({
      command: claude?.command ?? 'claude',
      ...(claude !== null && { commandPrefixArgs: claude.prefixArgs }),
      mcpConfig: '{"mcpServers":{}}',
      tools: SERVER_CLAUDE_TOOLS,
      cwd: workDir,
    }),
    codex: createCodexBotEngine({ resolveDeps: deps, cwd: workDir }),
  };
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

/** Opens the server's data, after keeping a copy of it when it has to be updated (see core's `openMigrated`). */
export async function openServerRuntime(options: ServerRuntimeOptions): Promise<ServerRuntime> {
  const { db, paused } = openMigrated(options.dbFile, options.free ? { free: options.free } : {});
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
  const cli = options.cliEngines ?? (options.cliWorkDir !== undefined ? serverCliEngines(options.cliWorkDir) : {});
  const orchestrator = new Orchestrator({
    db,
    threads,
    engine: new EngineRouter({ defaultEngine: 'ollama', engines: { ...engines, ...cli } }),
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

  const phoneText = (raw: string): string => redactor.text(raw).slice(0, OWN_SERVER_REPLY_MAX * 2);
  const runningIn = db.prepare("SELECT 1 FROM run WHERE thread_id = ? AND status IN ('queued', 'running') LIMIT 1");
  const lastErrorIn = db.prepare('SELECT status, error_code FROM run WHERE thread_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 1');
  const toSummary = (t: { id: string; title: string; botId?: string; updatedAt: string }): PhoneChatSummary => ({
    id: t.id,
    title: redactor.text(t.title).slice(0, 200),
    botId: t.botId ?? null,
    updatedAt: t.updatedAt,
  });

  return {
    db,
    paused,
    bots: () => bots.list().map((b) => ({ id: b.id, name: b.name, engine: b.engine })),
    // Only chats with a bot: a routine's chats are listed too, so the phone sees what ran.
    chats: () => threads.list().filter((t) => t.botId !== undefined && t.roomId === undefined).slice(0, PHONE_CHATS_MAX).map(toSummary),
    chat: (id) => {
      const thread = threads.get(id, { limit: PHONE_MESSAGES_MAX * 2 });
      if (thread === null || thread.roomId !== undefined) return null;
      const last = lastErrorIn.get(id) as { status: string; error_code: string | null } | undefined;
      return {
        ...toSummary(thread),
        running: runningIn.get(id) !== undefined,
        error: last?.status === 'error' ? (last.error_code ?? 'UNKNOWN') : null,
        messages: thread.messages
          .filter((m) => m.role === 'user' || m.role === 'assistant')
          .slice(-PHONE_MESSAGES_MAX)
          .map((m) => ({ id: m.id, role: m.role as 'user' | 'assistant', text: phoneText(m.text), at: m.createdAt })),
      };
    },
    startChat: (botId, text) => {
      const bot = bots.get(botId);
      if (bot === null) return null;
      return threads.createFor({ title: withoutPastedSecrets(text).trim().slice(0, 60), botId: bot.id }, (chatId) => ({ chatId, runId: orchestrator.send({ threadId: chatId, text }).runId }));
    },
    sendChat: (chatId, text) => {
      const thread = threads.get(chatId, { limit: 1 });
      if (thread === null || thread.roomId !== undefined) return null;
      if (runningIn.get(chatId) !== undefined) throw new ThreadBusyError();
      return { runId: orchestrator.send({ threadId: chatId, text }).runId };
    },
    addBot: (input) => {
      const bot = bots.create({
        name: input.name,
        avatar: 'sky',
        engine: input.engine as never,
        ...(input.model !== undefined && { model: input.model }),
        ...(input.rolePrompt !== undefined && { rolePrompt: input.rolePrompt }),
        // Nobody may be at the phone to answer: a step that would ask is refused.
        approvalLevel: 'ask_risky',
      });
      return { id: bot.id, name: bot.name, engine: bot.engine };
    },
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
