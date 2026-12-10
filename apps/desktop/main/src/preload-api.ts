import type { IpcChannel, IpcRequest } from '@majarra/shared';
import { IPC_CHANNEL_NAMES, isIpcChannelName } from '@majarra/shared/channels';

export type InvokeFn = (channel: IpcChannel, payload: unknown) => Promise<unknown>;

export interface RendererApi {
  readonly channels: readonly IpcChannel[];
  invoke<C extends IpcChannel>(channel: C, payload: IpcRequest<C>): Promise<unknown>;
}

/**
 * The only object the renderer sees (window.majarra). It refuses channels off the
 * allowlist locally; main validates again, since the renderer is never trusted.
 */
export function createRendererApi(invoke: InvokeFn): RendererApi {
  return Object.freeze({
    channels: IPC_CHANNEL_NAMES,
    invoke: async (channel: IpcChannel, payload: unknown) => {
      if (!isIpcChannelName(channel)) {
        return { ok: false, error: { code: 'UNKNOWN_CHANNEL', message: 'Channel is not allowlisted' } };
      }
      return invoke(channel, payload);
    },
  });
}
