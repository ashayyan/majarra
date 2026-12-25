import type { EngineDetectResult, EngineErrorCode, EngineEvent, EngineInput, TeamEffort } from '@majarra/shared';

/** Every adapter must end a run within this long after its AbortSignal fires. */
export const CANCEL_DEADLINE_MS = 1_000;

/** A prior text turn of a thread, for an engine that must rebuild its context (ADR 0001 §6). */
export interface HistoryTurn {
  readonly role: 'user' | 'assistant';
  readonly text: string;
  /**
   * Rooms (P2-B2): the name of the room member who wrote this assistant message, when it was not
   * the member whose turn this is. Absent for the person's messages and the member's own replies.
   */
  readonly speaker?: string;
}

/**
 * Engine process milestones for speed telemetry (P1.5-B5): `spawn` once the OS started the
 * process, `init` when it first reported ready (Claude: its system/init line).
 */
export type EngineTimingMark = 'spawn' | 'init';

/** P3-B7: one backup for a turn: an engine and, when set, its model (else that engine's default). */
export interface EngineFallback {
  readonly engine: string;
  readonly model?: string;
}

export interface EngineRunRequest {
  /** Caller-chosen id, unique among live runs on this adapter. */
  readonly runId: string;
  /**
   * The Majarra thread this turn belongs to. Adapters may keep one warm engine session per
   * thread (ADR 0001); a second turn on a thread whose turn is still running fails with BUSY.
   */
  readonly threadId: string;
  readonly prompt: string;
  /**
   * The thread's earlier turns, oldest first, without this one. Used only when the adapter has
   * no live session that already saw them (first turn, crash, idle close, eviction, config change).
   */
  readonly history?: readonly HistoryTurn[];
  /**
   * Builds the first user message of a new process from the new prompt (P2-B4: memory facts,
   * running summary and newest turns under a token cap). Called only when the adapter starts a
   * session that has seen nothing of the thread, never on a warm turn, so the block stays the
   * process's fixed first message (ADR 0001, cache-stable prefix). Absent, or if it throws, the
   * adapter quotes `history` itself (buildRecoveryPrompt).
   */
  readonly recoveryPrompt?: (prompt: string) => string;
  /**
   * Role/system text injected ahead of the conversation. Part of the session's config
   * fingerprint: a different value starts a fresh session (with recovery).
   */
  readonly instructions?: string;
  /**
   * Model for this turn (a bot's, P2-B1), in place of the adapter's default. Part of the config
   * fingerprint like instructions: a different value starts a fresh session.
   */
  readonly model?: string;
  /**
   * Model teams: how hard the model thinks, in Majarra's levels; each adapter maps it to its own
   * setting (shared ENGINE_EFFORT) and ignores it when it has none. Part of the config fingerprint
   * like model. Absent: the engine's default.
   */
  readonly effort?: TeamEffort;
  /**
   * The bot asks for every step (approval level ask_always, P2-B8): the engine must route every
   * tool call to the permission handler, including the reads it would otherwise run unasked.
   * Part of the config fingerprint like model. Absent or false: the engine's default prompting.
   */
  readonly askEveryTool?: boolean;
  /**
   * The engine this turn runs on (a bot's, D26), by its BOT_ENGINES id. Read only by EngineRouter;
   * a single adapter ignores it. Absent: the router's default engine.
   */
  readonly engine?: string;
  /**
   * P3-B7: backups, by BOT_ENGINES id and model, tried in order when the turn's engine fails
   * before it has answered (EngineRouter). Read only by EngineRouter; a single adapter ignores it.
   */
  readonly fallbacks?: readonly EngineFallback[];
  /**
   * P3-Q1: the engine (BOT_ENGINES id) that ran this thread's previous turn, from the run rows.
   * Read only by EngineRouter, which sets `fresh` on the turn of any other engine.
   */
  readonly lastEngine?: string;
  /**
   * P3-Q1: another engine answered on this thread since this one last could have (a provider
   * switch, or a backup that took a turn), so a warm session, process or saved resume id the
   * adapter keeps for the thread is out of date. The adapter drops it and starts from `history`
   * (or `recoveryPrompt`) as for a new session. A session that has seen nothing yet is kept.
   */
  readonly fresh?: boolean;
  /**
   * Accounts (owner, 2026-12-17): the account this turn runs on. With `profileDir`, EngineRouter
   * runs the turn on that profile's own engine: the same CLI started with its own config folder.
   * Read only by EngineRouter; a single adapter ignores it. Never a key or token.
   */
  readonly account?: { readonly id: string; readonly profileDir?: string };
  /** Called by EngineRouter when a backup takes the turn over, before any of its events. Core-only. */
  readonly onEngineSwitch?: (engine: string, model: string | undefined, reason: EngineErrorCode) => void;
  /** Asked by EngineRouter as the turn is about to go to a backup; one that may not take it is passed over. Core-only. */
  readonly mayTakeOver?: (backup: EngineFallback) => boolean;
  /**
   * Work the turn as a goal (P11-B1): an engine with its own goal loop (Codex `thread/goal/*`)
   * keeps taking turns on `objective` until it calls the goal done, blocked or out of budget, and
   * the run ends after its last turn; every turn's text, tools and approvals stay in this one run.
   * `prompt` still carries the same text, so an engine without goals runs one plain turn, and so
   * does an engine that refuses the goal. Core-only, like onToolResult.
   */
  readonly goal?: { readonly objective: string };
  /**
   * Called when a tool the run announced has finished running (Claude reports this as a
   * tool_result). Core-only: it never becomes an engine event, so the renderer stream is unchanged.
   */
  readonly onToolResult?: (toolCallId: string, status: 'done' | 'error') => void;
  /**
   * Called with each process milestone, in order, only by the turn that started a new engine
   * process; a turn on a warm process (ADR 0001) reports none. Core-only, like onToolResult:
   * the caller stamps the time, and the renderer stream is unchanged.
   */
  readonly onTiming?: (mark: EngineTimingMark) => void;
  /** The folder this turn works in, on this PC only, for an engine with one fixed folder (Codex, ACP). Absent: the engine's own. */
  readonly cwd?: string;
  /** What the engine may touch: 'read' for a plan, 'none' for a side question. Part of the config fingerprint. Absent: as the bot's level says. */
  readonly access?: EngineAccess;
  /** Every send of this message waits for a card. Read only by a chat's team (withTeams), for its roles. */
  readonly unattended?: true;
  /** Nobody is at the computer, so only engines that may work alone take part. Read only by a chat's team. */
  readonly alone?: true;
  /** Pictures the person attached to this turn. Held in memory only and never logged. */
  readonly pictures?: readonly EnginePicture[];
  /** How full the engine's own context is, when it says so. Core-only. */
  readonly onContext?: (reading: EngineContextReading) => void;
  /** A piece of a running command's output. Core-only; the caller masks it and stores none of it. */
  readonly onToolOutput?: (toolCallId: string, chunk: string) => void;
}

export type EngineAccess = 'read' | 'none';
export interface EngineContextReading {
  readonly usedTokens: number;
  readonly windowTokens: number | null;
  /** The vendor's tool has just summed the chat up by itself. */
  readonly compacted?: true;
}
export interface EnginePicture {
  readonly data: Uint8Array;
  readonly mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
  readonly name: string;
}

/**
 * Pre-warm one thread's engine process (P1.5-B4). Carries everything that shapes the process's
 * config fingerprint, so the turn that follows with the same values reuses the process.
 */
export interface EngineWarmRequest {
  readonly threadId: string;
  /** Same meaning as EngineRunRequest.instructions; pass the exact same text the turn will. */
  readonly instructions?: string;
  /** Same meaning as EngineRunRequest.model. */
  readonly model?: string;
  /** Same meaning as EngineRunRequest.effort. */
  readonly effort?: TeamEffort;
  /** Same meaning as EngineRunRequest.askEveryTool. */
  readonly askEveryTool?: boolean;
  /** Same meaning as EngineRunRequest.engine. */
  readonly engine?: string;
  /** Same meaning as EngineRunRequest.access. */
  readonly access?: EngineAccess;
  /** Same meaning as EngineRunRequest.cwd. */
  readonly cwd?: string;
}

/**
 * One interface for every runtime (PLAN §3, P1-B1).
 *
 * Stream rules, enforced by the shared contract suite:
 * - every event passes `engineEventSchema`, carries the request's runId, and seq counts 0, 1, 2…
 * - exactly one terminal event (`result` or `error`), and it is the last one
 * - cancel = abort the signal given to `start`; the stream then ends with
 *   `result { status: 'cancelled' }` within CANCEL_DEADLINE_MS
 * - after `approval_request` the run waits until `send()` delivers the decision or it is cancelled
 */
export interface EngineAdapter {
  readonly id: string;
  detect(): Promise<EngineDetectResult>;
  start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent>;
  send(runId: string, input: EngineInput): Promise<void>;
  /**
   * Kill switch / app quit: end every engine process this adapter keeps (warm sessions and
   * live runs, with their process trees). Live runs end as cancelled. Optional: adapters
   * without long-lived processes have nothing to close.
   */
  closeAll?(): Promise<void>;
  /**
   * Start the thread's engine process ahead of its next turn, so that turn pays no spawn or
   * load time (P1.5-B4). Never sends a prompt and never costs tokens. Resolves true once a
   * process with this config is up for the thread, false when none could be started (no free
   * slot, the thread is busy with another config, the engine failed to start). Never rejects.
   * Optional: adapters without long-lived processes (Codex today) leave it out.
   */
  prewarm?(request: EngineWarmRequest): Promise<boolean>;
  /**
   * The id of the engine a request naming `engine` runs on, for the run and usage rows (D26).
   * EngineRouter answers per engine; absent, every turn runs on this adapter's own `id`.
   */
  engineIdFor?(engine: string | undefined): string;
  /**
   * The chat is being deleted: end its idle session and drop the saved resume id. A chat whose
   * turn still runs is left until that turn ends. Every wrapper passes this on.
   */
  forgetThread?(threadId: string): Promise<void>;
}

export type EngineInputErrorCode =
  | 'INVALID_INPUT'
  | 'UNKNOWN_RUN'
  | 'DUPLICATE_RUN'
  | 'NOT_WAITING'
  /** A turn is already running on that thread. */
  | 'BUSY'
  /**
   * P7-B1 steering: the run waits on the person's answer to an approval, so a note (user_text) is
   * not taken now: only an approval_decision answers it.
   */
  | 'AWAITING_APPROVAL'
  | 'UNSUPPORTED';

export class EngineInputError extends Error {
  override readonly name = 'EngineInputError';
  constructor(
    readonly code: EngineInputErrorCode,
    message: string,
  ) {
    super(message);
  }
}
