export const PACKAGE_NAME = '@majarra/shared';

export {
  IPC_CHANNELS,
  ipcRequestSchemas,
  isIpcChannel,
  parseIpcRequest,
  type IpcChannel,
  type IpcErrorCode,
  type IpcIssue,
  type IpcParseResult,
  type IpcRequest,
  type IpcResponseData,
} from './ipc.js';

export {
  IPC_CHANNEL_NAMES,
  IPC_PUSH_CHANNEL_NAMES,
  RUN_EVENT_CHANNEL,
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
  IpcResponses,
  MessageRole,
  ThreadDetail,
  ThreadMessage,
  ThreadSummary,
} from './thread.js';
