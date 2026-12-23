import { godModeRequestSchemas, type GodModeChannel, type GodModeState, type IpcRequest } from '@majarra/shared';
import { NotImplementedError, type IpcHandlers } from './ipc-router.js';

/**
 * God mode for the window (2026-12-17): core's GodMode behind it. Only the person turns it on,
 * from the warning screen with the typed phrase (the request schema checks it too); nothing here
 * is on the MCP bridge. Turning on and off is written to the logbook by GodMode itself.
 */
export interface GodModeForIpc {
  state(): GodModeState;
  /** Throws NotFoundError for a chat or bot that is not there. */
  enable(input: IpcRequest<'godMode.enable'>): GodModeState;
  stop(id?: string): GodModeState;
}

type GodHandlers = Pick<IpcHandlers, GodModeChannel | 'settings.addNeverRule'>;

/** The longest this PC can keep a session on today, in minutes. */
const LONGEST_MINUTES = 240;

export function godModeHandlers(god: GodModeForIpc | undefined, notYet: (channel: string) => () => Promise<never>): GodHandlers {
  const waiting = Object.fromEntries([...Object.keys(godModeRequestSchemas), 'settings.addNeverRule'].map((c) => [c, notYet(c)])) as unknown as GodHandlers;
  if (!god) return waiting;
  return {
    ...waiting,
    'godMode.get': async () => god.state(),
    'godMode.enable': async (input) => {
      if (input.target.kind !== 'pc' || input.minutes > LONGEST_MINUTES) throw new NotImplementedError('godMode.enable');
      return god.enable(input);
    },
    'godMode.stop': async ({ id }) => god.stop(id),
  };
}
