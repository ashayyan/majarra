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

export { IPC_CHANNEL_NAMES, isIpcChannelName, type IpcChannelName } from './channels.js';

export type {
  AppPingResponse,
  IpcResponses,
  MessageRole,
  ThreadDetail,
  ThreadMessage,
  ThreadSummary,
} from './thread.js';
