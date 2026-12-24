/**
 * The part of the Codex app-server protocol (v2, stdio JSON-RPC) that Majarra speaks.
 *
 * Copied, trimmed to the fields we read or send, from the generated TypeScript bindings in
 * github.com/openai/codex `codex-rs/app-server-protocol/schema/typescript` (main, 2026-12-11).
 * Copyright OpenAI. Licensed under the Apache License, Version 2.0
 * (http://www.apache.org/licenses/LICENSE-2.0). Field names and shapes are unchanged; unions keep
 * only the members we handle, and everything else is read as unknown.
 *
 * Wire notes (codex-rs/app-server-protocol/src/rpc.rs): JSON-RPC 2.0 framing without the
 * `"jsonrpc": "2.0"` field, one JSON object per line on stdin/stdout. The client sends
 * `initialize`, then the `initialized` notification, before any other request.
 */

export type RequestId = string | number;

export interface JsonRpcRequest {
  readonly id: RequestId;
  readonly method: string;
  readonly params?: unknown;
}

export interface JsonRpcNotification {
  readonly method: string;
  readonly params?: unknown;
}

export interface JsonRpcError {
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
}

export interface JsonRpcResponse {
  readonly id: RequestId;
  readonly result?: unknown;
  readonly error?: JsonRpcError;
}

// ------------------------------------------------------------------------------- handshake

export interface ClientInfo {
  name: string;
  title: string | null;
  version: string;
}

export interface InitializeCapabilities {
  experimentalApi: boolean;
  requestAttestation: boolean;
  optOutNotificationMethods?: string[] | null;
}

export interface InitializeParams {
  clientInfo: ClientInfo;
  capabilities: InitializeCapabilities | null;
}

export interface InitializeResponse {
  userAgent: string;
  platformFamily: string;
  platformOs: string;
}

// --------------------------------------------------------------------------------- account

export type PlanType = string;

/** `account/read`. Majarra keeps only `type` and `planType`, never the e-mail or user id. */
export interface GetAccountParams {
  refreshToken?: boolean;
}

export type Account =
  | { type: 'apiKey' }
  | { type: 'chatgpt'; email: string | null; planType: PlanType; workspaceName: string | null }
  | { type: 'amazonBedrock' }
  | { type: 'gcp' };

export interface GetAccountResponse {
  account: Account | null;
  requiresOpenaiAuth: boolean;
}

export interface RateLimitWindow {
  usedPercent: number;
  windowDurationMins: number | null;
  resetsAt: number | null;
}

export interface CreditsSnapshot {
  hasCredits: boolean;
  unlimited: boolean;
  balance: string | null;
}

export interface RateLimitSnapshot {
  limitId: string | null;
  limitName: string | null;
  primary: RateLimitWindow | null;
  secondary: RateLimitWindow | null;
  credits: CreditsSnapshot | null;
  planType: PlanType | null;
  rateLimitReachedType: string | null;
}

/** `account/rateLimits/read` response. */
export interface GetAccountRateLimitsResponse {
  rateLimits: RateLimitSnapshot;
}

/** `account/rateLimits/updated`: sparse; merge into the last snapshot. */
export interface AccountRateLimitsUpdatedNotification {
  rateLimits: RateLimitSnapshot;
}

/** `account/updated`: `authMode` null means the CLI is signed out now. */
export interface AccountUpdatedNotification {
  authMode: string | null;
  planType: PlanType | null;
}

// --------------------------------------------------------------------------------- threads

export type AskForApproval = 'untrusted' | 'on-request' | 'never';
export type SandboxMode = 'read-only' | 'workspace-write' | 'danger-full-access';

export interface ThreadStartParams {
  model?: string | null;
  cwd?: string | null;
  approvalPolicy?: AskForApproval | null;
  sandbox?: SandboxMode | null;
  developerInstructions?: string | null;
  ephemeral?: boolean | null;
  serviceName?: string | null;
}

export interface Thread {
  id: string;
}

export interface ThreadStartResponse {
  thread: Thread;
  model: string;
}

export interface ThreadResumeParams {
  threadId: string;
  model?: string | null;
  cwd?: string | null;
  approvalPolicy?: AskForApproval | null;
  sandbox?: SandboxMode | null;
  developerInstructions?: string | null;
  excludeTurns?: boolean;
}

export type ThreadResumeResponse = ThreadStartResponse;

// ----------------------------------------------------------------------------------- turns

export interface TextUserInput {
  type: 'text';
  text: string;
  text_elements: unknown[];
}

/** A picture as an address: ours are always `data:` ones, so no file is written. */
export interface ImageUserInput {
  type: 'image';
  url: string;
}

export interface TurnStartParams {
  threadId: string;
  input: (TextUserInput | ImageUserInput)[];
  approvalPolicy?: AskForApproval | null;
  model?: string | null;
  /** Reasoning effort for this turn and the ones after it: minimal, low, medium, high or xhigh. */
  effort?: string | null;
}

export type TurnStatus = 'completed' | 'interrupted' | 'failed' | 'inProgress';

/** `codexErrorInfo`: a string tag, or an object with one tag key (`{ httpConnectionFailed: {...} }`). */
export type CodexErrorInfo = string | Record<string, unknown>;

export interface TurnError {
  message: string;
  codexErrorInfo: CodexErrorInfo | null;
  additionalDetails: string | null;
}

export interface Turn {
  id: string;
  status: TurnStatus;
  error: TurnError | null;
}

export interface TurnStartResponse {
  turn: Turn;
}

export interface TurnSteerParams {
  threadId: string;
  input: (TextUserInput | ImageUserInput)[];
  expectedTurnId: string;
}

export interface TurnInterruptParams {
  threadId: string;
  turnId: string;
}

export interface TurnStartedNotification {
  threadId: string;
  turn: Turn;
}

export type TurnCompletedNotification = TurnStartedNotification;

/** `error` notification; `willRetry` false means the turn is about to fail with it. */
export interface ErrorNotification {
  error: TurnError;
  willRetry: boolean;
  threadId: string;
  turnId: string;
}

// ----------------------------------------------------------------------------------- items

export interface FileUpdateChange {
  path: string;
  kind: unknown;
  diff: string;
}

export type ThreadItem =
  | { type: 'agentMessage'; id: string; text: string }
  | { type: 'reasoning'; id: string; summary: string[]; content: string[] }
  | {
      type: 'commandExecution';
      id: string;
      command: string;
      cwd: string;
      status: 'inProgress' | 'completed' | 'failed' | 'declined';
      exitCode: number | null;
    }
  | { type: 'fileChange'; id: string; changes: FileUpdateChange[]; status: 'inProgress' | 'completed' | 'failed' | 'declined' }
  | {
      type: 'mcpToolCall';
      id: string;
      server: string;
      tool: string;
      status: 'inProgress' | 'completed' | 'failed';
      arguments: unknown;
    }
  | { type: 'webSearch'; id: string; query: string }
  | { type: string; id: string };

export interface ItemNotification {
  item: ThreadItem;
  threadId: string;
  turnId: string;
}

/** `item/agentMessage/delta`, `item/reasoning/textDelta`, `item/reasoning/summaryTextDelta`. */
export interface ItemDeltaNotification {
  threadId: string;
  turnId: string;
  itemId: string;
  delta: string;
}

export interface TokenUsageBreakdown {
  totalTokens: number;
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteInputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number;
}

/** `total` is the thread's running total; `last` the latest model call's own usage. */
export interface ThreadTokenUsage {
  total: TokenUsageBreakdown;
  last: TokenUsageBreakdown;
  modelContextWindow: number | null;
}

export interface ThreadTokenUsageUpdatedNotification {
  threadId: string;
  turnId: string;
  tokenUsage: ThreadTokenUsage;
}

// ------------------------------------------------------------------------------- approvals

/** Server request `item/commandExecution/requestApproval`. */
export interface CommandExecutionRequestApprovalParams {
  threadId: string;
  turnId: string;
  itemId: string;
  approvalId?: string | null;
  reason?: string | null;
  command?: string | null;
  cwd?: string | null;
}

export type CommandExecutionApprovalDecision = 'accept' | 'acceptForSession' | 'decline' | 'cancel';

/** Server request `item/fileChange/requestApproval`. */
export interface FileChangeRequestApprovalParams {
  threadId: string;
  turnId: string;
  itemId: string;
  reason?: string | null;
  grantRoot?: string | null;
}

export type FileChangeApprovalDecision = 'accept' | 'acceptForSession' | 'decline' | 'cancel';

/** Server request `item/permissions/requestApproval`. */
export interface PermissionsRequestApprovalParams {
  threadId: string;
  turnId: string;
  itemId: string;
  cwd: string;
  reason: string | null;
  permissions: { network: unknown; fileSystem: unknown };
}

export interface PermissionsRequestApprovalResponse {
  permissions: { network?: unknown; fileSystem?: unknown };
  scope: 'turn' | 'session';
}

export const METHOD = {
  initialize: 'initialize',
  initialized: 'initialized',
  accountRead: 'account/read',
  rateLimitsRead: 'account/rateLimits/read',
  threadStart: 'thread/start',
  threadResume: 'thread/resume',
  turnStart: 'turn/start',
  turnSteer: 'turn/steer',
  turnInterrupt: 'turn/interrupt',
  threadGoalSet: 'thread/goal/set',
  threadGoalClear: 'thread/goal/clear',
  // Notifications from the server.
  error: 'error',
  turnStarted: 'turn/started',
  turnCompleted: 'turn/completed',
  itemStarted: 'item/started',
  itemCompleted: 'item/completed',
  agentMessageDelta: 'item/agentMessage/delta',
  /** A piece of a running command's output: `{ threadId, turnId, itemId, delta }`. */
  commandOutputDelta: 'item/commandExecution/outputDelta',
  /** P8-F2: the agent's plan (its todo list) changed: `{ explanation, plan: [{ step, status }] }`. */
  turnPlanUpdated: 'turn/plan/updated',
  tokenUsageUpdated: 'thread/tokenUsage/updated',
  threadGoalUpdated: 'thread/goal/updated',
  threadGoalCleared: 'thread/goal/cleared',
  rateLimitsUpdated: 'account/rateLimits/updated',
  accountUpdated: 'account/updated',
  // Requests from the server.
  commandApproval: 'item/commandExecution/requestApproval',
  fileChangeApproval: 'item/fileChange/requestApproval',
  permissionsApproval: 'item/permissions/requestApproval',
  elicitation: 'mcpServer/elicitation/request',
} as const;

// ----------------------------------------------------------------------------------- goals

/**
 * A thread goal's status (`ThreadGoalStatus` in the v2 bindings). Codex takes turns on its own
 * while a goal is `active`; every other status ends the loop.
 */
export type ThreadGoalStatus = 'active' | 'paused' | 'blocked' | 'usageLimited' | 'budgetLimited' | 'complete';

/** Statuses after which Codex starts no further turn on the goal. */
export const GOAL_STOPPED_STATUSES: ReadonlySet<string> = new Set(['paused', 'blocked', 'usageLimited', 'budgetLimited', 'complete']);

/** Codex refuses a longer objective. */
export const GOAL_OBJECTIVE_MAX = 4_000;

/** `thread/goal/set` params. A new objective replaces the goal and resets its usage. */
export interface ThreadGoalSetParams {
  threadId: string;
  objective?: string;
  status?: ThreadGoalStatus;
  tokenBudget?: number | null;
  /** Who asked: a missing origin does not count as the user's authorization. */
  origin?: 'user' | 'automatic';
}

/** `thread/goal/updated` notification. */
export interface ThreadGoalUpdatedNotification {
  threadId: string;
  turnId: string | null;
  goal: { threadId: string; objective: string; status: ThreadGoalStatus; tokenBudget: number | null; tokensUsed: number; timeUsedSeconds: number; createdAt: number; updatedAt: number };
}
