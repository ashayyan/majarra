import { modelToolsRequestSchemas, type ModelToolsChannel } from '@majarra/shared';
import type { IpcHandlers } from './ipc-router.js';

/** What models can do for the window: abilities, tool installs, web research, making pictures and reading aloud. */
export function modelHandlers(notYet: (channel: string) => () => Promise<never>): Pick<IpcHandlers, ModelToolsChannel> {
  return Object.fromEntries(Object.keys(modelToolsRequestSchemas).map((c) => [c, notYet(c)])) as unknown as Pick<IpcHandlers, ModelToolsChannel>;
}
