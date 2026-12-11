export const PACKAGE_NAME = '@majarra/shared';

export {
  IPC_CHANNELS,
  ipcRequestSchemas,
  isIpcChannel,
  parseClipboardWrite,
  parseIpcRequest,
  type ClipboardWriteParseResult,
  type IpcChannel,
  type IpcErrorCode,
  type IpcIssue,
  type IpcParseResult,
  type IpcRequest,
  type IpcResponseData,
} from './ipc.js';

export {
  CLIPBOARD_WRITE_CHANNEL,
  IPC_CHANNEL_NAMES,
  IPC_PUSH_CHANNEL_NAMES,
  MAX_CLIPBOARD_TEXT,
  RUN_EVENT_CHANNEL,
  THREAD_UPDATED_CHANNEL,
  USAGE_UPDATED_CHANNEL,
  isIpcChannelName,
  isIpcPushChannelName,
  type IpcChannelName,
  type IpcPushChannelName,
} from './channels.js';

export {
  parseRunEventPayload,
  runEventPayloadSchema,
  type RunEventParseResult,
  type RunEventPayload,
} from './run-event.js';

export {
  THREAD_TITLE_MAX,
  parseThreadUpdatedPayload,
  threadUpdatedPayloadSchema,
  type ThreadUpdatedParseResult,
  type ThreadUpdatedPayload,
} from './thread-updated.js';

export {
  BOT_BUDGET_REACHED,
  CAP_REACHED_CODES,
  CAP_SCOPES,
  ROOM_CAP_MAX_USD,
  ROOM_CAP_REACHED,
  ROUTINE_CAP_REACHED,
  RUN_STOP_REASONS,
  botBudgetSchema,
  runStopSchema,
  spendingCapSchema,
  type BotBudgetFigures,
  type CapReachedCode,
  type CapScope,
  type RunStop,
  type SpendingCapFigures,
} from './budget.js';

export {
  APPROVAL_RISKS,
  ENGINE_DETECT_STATES,
  ENGINE_ERROR_CODES,
  ENGINE_EVENT_TYPES,
  engineDetectSchema,
  engineEventSchema,
  engineInputSchema,
  isTerminalEvent,
  parseEngineEvent,
  type EngineDetectResult,
  type EngineErrorCode,
  type EngineEvent,
  type EngineEventBody,
  type EngineEventParseResult,
  type EngineEventType,
  type EngineInput,
} from './engine.js';
export type {
  AppPingResponse,
  ApprovalDecideResponse,
  CancelRunResponse,
  IpcResponses,
  MessageRole,
  PrewarmResponse,
  ReportPaintResponse,
  StopAllResponse,
  ThreadDetail,
  ThreadMessage,
  ThreadSummary,
} from './thread.js';

export {
  approvalListPendingResponseSchema,
  pendingApprovalSchema,
  type ApprovalListPendingResponse,
  type PendingApproval,
} from './approval.js';

export { LOCALES, localeSchema, type Locale, type LocaleResponse } from './settings.js';

export {
  MAX_SECRET_VALUE_BYTES,
  SECRET_CHANNELS,
  SECRET_LABEL_PATTERN,
  isSecretLabel,
  secretLabelSchema,
  secretRequestSchemas,
  secretResponseSchemas,
  secretValueSchema,
  utf8Length,
  type SecretChannel,
  type SecretDeleteResponse,
  type SecretHasResponse,
  type SecretListResponse,
  type SecretPutResponse,
} from './secret.js';

export {
  USAGE_CHANNELS,
  USAGE_DAILY_MAX_DAYS,
  USAGE_RECONCILIATIONS,
  parseUsageUpdatedPayload,
  usageDaySchema,
  usageRequestSchemas,
  usageResponseSchemas,
  usageRunSchema,
  usageTodaySchema,
  type UsageChannel,
  type UsageDailyResponse,
  type UsageDay,
  type UsageReconciliation,
  type UsageRun,
  type UsageRunsResponse,
  type UsageToday,
  type UsageTodayResponse,
  type UsageUpdatedParseResult,
  type UsageUpdatedPayload,
} from './usage.js';

export {
  MEMORY_CHANNELS,
  MEMORY_LIST_MAX,
  MEMORY_TEXT_MAX,
  memoryFactSchema,
  memoryRequestSchemas,
  memoryResponseSchemas,
  type MemoryAddResponse,
  type MemoryChannel,
  type MemoryFactView,
  type MemoryForgetResponse,
  type MemoryListResponse,
  type MemoryUpdateResponse,
} from './memory.js';

export {
  APPROVAL_LEVELS,
  AVAILABLE_BOT_ENGINES,
  BOT_AVATARS,
  BOT_BUDGET_MAX_USD,
  BOT_CHANNELS,
  BOT_ENGINES,
  BOT_ERROR_CODES,
  BOT_NAME_MAX,
  BOT_ROLE_PROMPT_MAX,
  BOT_TONES,
  MAX_BOTS,
  botCreateSchema,
  botNameSchema,
  botPatchSchema,
  botRequestSchemas,
  botResponseSchemas,
  botSchema,
  isBotModelId,
  type ApprovalLevel,
  type Bot,
  type BotAvatar,
  type BotChannel,
  type BotCreateInput,
  type BotDeleteResponse,
  type BotEngine,
  type BotErrorCode,
  type BotListResponse,
  type BotPatch,
  type BotTone,
} from './bot.js';

export {
  THREAD_PAGE_MAX,
  TOOL_INPUT_TEXT_MAX,
  TOOL_RUN_STATUSES,
  TOOL_TARGET_MAX,
  toolDetailSchema,
  toolInputText,
  toolSummarySchema,
  toolTarget,
  type ToolDetail,
  type ToolRunStatus,
  type ToolSummary,
} from './tool.js';

export {
  MAX_ROOM_MEMBERS,
  ROOM_CHANNELS,
  ROOM_ERROR_CODES,
  ROOM_NAME_MAX,
  roomCreateSchema,
  roomNameSchema,
  roomPatchSchema,
  roomRequestSchemas,
  roomResponseSchemas,
  roomSchema,
  type Room,
  type RoomChannel,
  type RoomCreateInput,
  type RoomDeleteResponse,
  type RoomErrorCode,
  type RoomListResponse,
  type RoomPatch,
} from './room.js';

export {
  AUDIT_CHANNELS,
  AUDIT_KINDS,
  AUDIT_LIST_MAX,
  AUDIT_SUMMARY_MAX,
  auditEventSchema,
  auditRequestSchemas,
  auditResponseSchemas,
  type AuditChannel,
  type AuditEvent,
  type AuditKind,
  type AuditListResponse,
} from './audit.js';
