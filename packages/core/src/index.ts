export const PACKAGE_NAME = '@majarra/core';

export { FAKE_SCRIPTS, FakeEngine, type FakeEngineOptions, type FakeScript, type FakeStep } from './engines/fake-engine.js';
export {
  ClaudeAdapter,
  IDLE_CLOSE_MS,
  MAX_WARM_SESSIONS,
  PREWARM_READY_MS,
  type ClaudeAdapterOptions,
  type SessionClock,
} from './engines/claude/claude-adapter.js';
export { RECOVERY_BUDGET_CHARS, buildRecoveryPrompt } from './engines/recovery-prompt.js';
export { buildClaudeArgs, type ClaudeArgsOptions } from './engines/claude/claude-args.js';
export { detectClaudeCli, detectInstalledClaude, type DetectInstalledOptions } from './engines/claude/detect-claude.js';
export {
  resolveClaudeCommand,
  systemResolveDeps,
  type ClaudeCommand,
  type ResolveClaudeDeps,
} from './engines/claude/resolve-claude.js';
export {
  ClaudeStreamMapper,
  classifyClaudeTool,
  type ClaudeToolRisk,
  type MapResult,
  type PendingApproval,
  type ToolResult,
} from './engines/claude/stream-mapper.js';
export { MCP_SERVER_NAME, startMcpBridge, type McpBridge, type McpBridgeOptions } from './mcp/mcp-bridge.js';
export {
  CANCEL_DEADLINE_MS,
  EngineInputError,
  type EngineAdapter,
  type EngineInputErrorCode,
  type EngineRunRequest,
  type EngineTimingMark,
  type EngineWarmRequest,
  type HistoryTurn,
} from './engines/types.js';
export {
  DELTA_FRAME_MS,
  HISTORY_MESSAGE_LIMIT,
  Orchestrator,
  ThreadBusyError,
  type FrameTimers,
  type OrchestratorOptions,
  type RunOutcome,
  type StartedRun,
} from './orchestrator/orchestrator.js';
export {
  APPROVAL_TIMEOUT_MS,
  ApprovalNotFoundError,
  PolicyEngine,
  type ApprovalChoice,
  type ApprovalDecider,
  type ApprovalOutcome,
  type PolicyEngineOptions,
} from './policy/policy-engine.js';
export {
  BACKGROUND_DAILY_CAP_USD,
  BACKGROUND_JOB_TIMEOUT_MS,
  BACKGROUND_MAX_QUEUED,
  BackgroundQueue,
  TITLE_MAX_WORDS,
  cleanTitle,
  isMostlyArabic,
  type BackgroundJobKind,
  type BackgroundLogEntry,
  type BackgroundQueueOptions,
  type BackgroundScheduler,
} from './background/background-queue.js';
export * from './store/index.js';
