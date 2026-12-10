/**
 * Channel names only, with no zod import, so the sandboxed preload stays small.
 * ipc.ts checks at compile time that its schemas cover exactly these names.
 */
export const IPC_CHANNEL_NAMES = Object.freeze([
  'app.ping',
  'engine.detect',
  'thread.list',
  'thread.create',
  'thread.get',
  'thread.send',
  'approval.decide',
] as const);

export type IpcChannelName = (typeof IPC_CHANNEL_NAMES)[number];

export function isIpcChannelName(value: unknown): value is IpcChannelName {
  return typeof value === 'string' && (IPC_CHANNEL_NAMES as readonly string[]).includes(value);
}

/** The one channel main pushes on (main to renderer). The renderer never invokes it. */
export const RUN_EVENT_CHANNEL = 'run.event';

export const IPC_PUSH_CHANNEL_NAMES = Object.freeze([RUN_EVENT_CHANNEL] as const);

export type IpcPushChannelName = (typeof IPC_PUSH_CHANNEL_NAMES)[number];

export function isIpcPushChannelName(value: unknown): value is IpcPushChannelName {
  return typeof value === 'string' && (IPC_PUSH_CHANNEL_NAMES as readonly string[]).includes(value);
}
