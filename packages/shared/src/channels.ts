/**
 * Channel names only, with no zod import, so the sandboxed preload stays small.
 * ipc.ts checks at compile time that its schemas cover exactly these names.
 */
export const IPC_CHANNEL_NAMES = Object.freeze([
  'app.ping',
  'thread.list',
  'thread.create',
  'thread.get',
  'thread.send',
] as const);

export type IpcChannelName = (typeof IPC_CHANNEL_NAMES)[number];

export function isIpcChannelName(value: unknown): value is IpcChannelName {
  return typeof value === 'string' && (IPC_CHANNEL_NAMES as readonly string[]).includes(value);
}
