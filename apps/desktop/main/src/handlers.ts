import { ThreadNotFoundError, type ThreadStore } from '@majarra/core';
import { NotFoundError, NotImplementedError, type IpcHandlers } from './ipc-router.js';

export { NotFoundError, NotImplementedError };

export interface HandlerContext {
  appVersion: string;
  /** Local thread storage. Without it, thread.* answer NOT_IMPLEMENTED. */
  threads?: ThreadStore;
}

/** v0 handlers: app.ping always works; thread.* are backed by the local database when one is given. */
export function createDefaultHandlers(ctx: HandlerContext): IpcHandlers {
  const notYet = (channel: string) => async (): Promise<never> => {
    throw new NotImplementedError(channel);
  };
  const ping: IpcHandlers['app.ping'] = async ({ nonce }) => ({
    pong: true,
    nonce: nonce ?? null,
    version: ctx.appVersion,
  });

  const threads = ctx.threads;
  if (!threads) {
    return {
      'app.ping': ping,
      'thread.list': notYet('thread.list'),
      'thread.create': notYet('thread.create'),
      'thread.get': notYet('thread.get'),
      'thread.send': notYet('thread.send'),
    };
  }

  return {
    'app.ping': ping,
    'thread.list': async () => threads.list(),
    'thread.create': async ({ title }) => threads.create({ title }),
    'thread.get': async ({ threadId }) => threads.get(threadId),
    'thread.send': async ({ threadId, text }) => {
      try {
        return threads.send({ threadId, text });
      } catch (error) {
        if (error instanceof ThreadNotFoundError) throw new NotFoundError();
        throw error;
      }
    },
  };
}
