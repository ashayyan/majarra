import { orchestraRequestSchemas, type OrchestraChannel } from '@majarra/shared';
import type { IpcHandlers } from './ipc-router.js';

/** A chat's team for the window: which one it works with, whether its roles may run, and how they stand. */
export function orchestraHandlers(notYet: (channel: string) => () => Promise<never>): Pick<IpcHandlers, OrchestraChannel> {
  return Object.fromEntries(Object.keys(orchestraRequestSchemas).map((c) => [c, notYet(c)])) as unknown as Pick<IpcHandlers, OrchestraChannel>;
}
