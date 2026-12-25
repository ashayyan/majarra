import { actionClassFor, type ConnectorTools } from '@majarra/core';

const LOOK_EVERY_MS = 60_000;
/** A connected app that does not answer holds nothing up for longer. */
const WAIT_MS = 20_000;

export interface GodPayments {
  /** Whether a connected app could pay when they were last read. */
  ready(): boolean;
  /** Reads them again, at most once a minute: the bar asks all the time. */
  look(): void;
  /** Reads them now. Settles when that is done, or has taken too long; never rejects. */
  read(): Promise<void>;
}

/**
 * Whether a connected app can pay, which God mode needs for a purchase. Listing the apps opens
 * their connections, so a start reads them only for a session that goes on.
 */
export function createGodPayments(tools: Pick<ConnectorTools, 'list'>, now: () => number = Date.now): GodPayments {
  let ready = false;
  let readAt = now();
  const read = (): Promise<void> => {
    readAt = now();
    const done = tools
      .list()
      .then((offered) => {
        ready = offered.some((t) => actionClassFor({ tool: t.name.startsWith('mcp__') ? t.name : `mcp__majarra__${t.name}`, engineRisk: 'high', input: {} }, null)?.cls === 'spend');
      })
      .catch(() => undefined);
    return new Promise((resolve) => {
      const late = setTimeout(resolve, WAIT_MS);
      void done.then(() => {
        clearTimeout(late);
        resolve();
      });
    });
  };
  return {
    ready: () => ready,
    look: () => {
      if (now() - readAt >= LOOK_EVERY_MS) void read();
    },
    read,
  };
}
