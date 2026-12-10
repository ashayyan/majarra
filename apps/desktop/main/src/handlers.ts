import { NotImplementedError, type IpcHandlers } from './ipc-router.js';

export { NotImplementedError };

export interface HandlerContext {
  appVersion: string;
}

/** v0 handlers: app.ping works; thread.* wait for the thread model. */
export function createDefaultHandlers(ctx: HandlerContext): IpcHandlers {
  const notYet = (channel: string) => async (): Promise<never> => {
    throw new NotImplementedError(channel);
  };
  return {
    'app.ping': async ({ nonce }) => ({ pong: true, nonce: nonce ?? null, version: ctx.appVersion }),
    'thread.list': notYet('thread.list'),
    'thread.create': notYet('thread.create'),
    'thread.get': notYet('thread.get'),
    'thread.send': notYet('thread.send'),
  };
}
