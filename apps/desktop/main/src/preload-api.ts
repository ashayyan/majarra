import type { IpcChannel, IpcRequest } from '@majarra/shared';
import { IPC_CHANNEL_NAMES, RUN_EVENT_CHANNEL, isIpcChannelName } from '@majarra/shared/channels';

export type InvokeFn = (channel: IpcChannel, payload: unknown) => Promise<unknown>;

/** Listen on a push channel; returns the unsubscribe. The handler gets the payload only. */
export type SubscribeFn = (channel: typeof RUN_EVENT_CHANNEL, handler: (payload: unknown) => void) => () => void;

export interface RendererApi {
  readonly channels: readonly IpcChannel[];
  invoke<C extends IpcChannel>(channel: C, payload: IpcRequest<C>): Promise<unknown>;
  /**
   * Receive run.event payloads ({ threadId, event }) in seq order. Main validated them with
   * runEventPayloadSchema before sending. Returns an unsubscribe function.
   */
  onRunEvent(listener: (payload: unknown) => void): () => void;
}

/**
 * The only object the renderer sees (window.majarra). It refuses channels off the
 * allowlist locally; main validates again, since the renderer is never trusted.
 */
export function createRendererApi(invoke: InvokeFn, subscribe: SubscribeFn): RendererApi {
  return Object.freeze({
    channels: IPC_CHANNEL_NAMES,
    invoke: async (channel: IpcChannel, payload: unknown) => {
      if (!isIpcChannelName(channel)) {
        return { ok: false, error: { code: 'UNKNOWN_CHANNEL', message: 'Channel is not allowlisted' } };
      }
      return invoke(channel, payload);
    },
    onRunEvent: (listener: (payload: unknown) => void) => {
      if (typeof listener !== 'function') throw new TypeError('listener must be a function');
      let off: (() => void) | null = subscribe(RUN_EVENT_CHANNEL, (payload) => {
        try {
          listener(payload);
        } catch {
          // A renderer bug must not break delivery of later events.
        }
      });
      return () => {
        off?.();
        off = null;
      };
    },
  });
}
