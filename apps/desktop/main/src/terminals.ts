import { createRequire } from 'node:module';
import path from 'node:path';
import type { PtySpawn, TerminalManager } from '@majarra/core';

/**
 * P7-B6: where node-pty is. In the installed app, `resources/terminal/node_modules` (copied there by
 * scripts/stage-terminal.mjs, outside the asar because it is native); in development, this
 * package's own node_modules.
 */
export function terminalBase(packaged: boolean, resourcesPath: string, appPath: string): string {
  return packaged ? path.join(resourcesPath, 'terminal', 'package.json') : path.join(appPath, 'package.json');
}

/**
 * Load node-pty's spawn. Null where it is not shipped for this PC or fails to load: the terminal
 * then answers "unavailable" and the rest of Majarra runs as before. Loaded on the first open only.
 */
export function loadNodePty(base: string, log: (entry: { event: string }) => void): PtySpawn | null {
  try {
    // An exact folder, so node never walks up and loads some other copy it happens to find.
    const pty = createRequire(base)(path.join(path.dirname(base), 'node_modules', 'node-pty')) as { spawn?: unknown } | null;
    if (typeof pty?.spawn !== 'function') throw new Error('no spawn');
    return pty.spawn as PtySpawn;
  } catch {
    log({ event: 'terminal-unavailable' });
    return null;
  }
}

/** What the IPC handlers, the kill switch and quit use of the manager. */
export type TerminalService = Pick<TerminalManager, 'open' | 'write' | 'resize' | 'read' | 'kill' | 'killAll' | 'killThread'>;
