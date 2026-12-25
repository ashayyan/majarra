import { orchestraRequestSchemas, type OrchestraChannel } from '@majarra/shared';
import type { IpcHandlers } from './ipc-router.js';
import type { OrchestraForIpc } from './orchestra.js';

type Channel = OrchestraChannel | 'team.run' | 'pipeline.start';
const CHANNELS: readonly Channel[] = [...(Object.keys(orchestraRequestSchemas) as OrchestraChannel[]), 'team.run', 'pipeline.start'];

/**
 * A chat's team for the window: which one it works with, whether its roles may run, how they
 * stand, and a new chat that starts with one. `ipcError` maps what the stores and a send can refuse.
 */
export function orchestraHandlers(
  notYet: (channel: string) => () => Promise<never>,
  { orchestra, ipcError }: { readonly orchestra?: OrchestraForIpc | undefined; readonly ipcError: (error: unknown) => unknown },
): Pick<IpcHandlers, Channel> {
  if (!orchestra) return Object.fromEntries(CHANNELS.map((c) => [c, notYet(c)])) as unknown as Pick<IpcHandlers, Channel>;
  const answer = async <T>(call: () => T): Promise<T> => {
    try {
      return call();
    } catch (error) {
      throw ipcError(error);
    }
  };
  return {
    'thread.setTeam': ({ threadId, teamId }) => answer(() => orchestra.setTeam(threadId, teamId)),
    'team.check': (ask) => answer(() => orchestra.check(ask)),
    'team.live': ({ threadId }) => answer(() => ({ live: orchestra.live(threadId) })),
    'team.continue': ({ teamRunId }) => answer(() => orchestra.goOn(teamRunId)),
    'team.keep': ({ teamRunId, roleId }) => answer(() => orchestra.keep(teamRunId, roleId)),
    'team.run': ({ teamId, goal }) => answer(() => orchestra.run(teamId, goal)),
    'pipeline.start': (ask) => answer(() => orchestra.runBots(ask)),
  };
}
