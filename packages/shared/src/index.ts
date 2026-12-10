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
} from './ipc.js';

export { IPC_CHANNEL_NAMES, isIpcChannelName, type IpcChannelName } from './channels.js';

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
