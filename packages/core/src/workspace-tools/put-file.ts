import { randomUUID } from 'node:crypto';
import { chmod, link, lstat, mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { moveInto } from './move-into.js';
import type { PathGuard, PlacedPath } from './path-guard.js';

/** `moved`: the path leads somewhere else now. `taken`: a file is there already. */
export type PutResult = 'done' | 'moved' | 'taken';

/**
 * Writes a whole file at a placed path. The bytes go to a temp file beside it, which then takes
 * the name in one step: a half-written file is never seen, and a link at the name is replaced
 * instead of followed. Where the path leads is checked before, and again once the temp file is
 * there. Disk errors are thrown as they are.
 */
export async function putFile(guard: PathGuard, place: PlacedPath, bytes: string | Uint8Array, options: { readonly over: boolean }): Promise<PutResult> {
  if (!(await guard.still(place))) return 'moved';
  const dir = path.dirname(place.real);
  await mkdir(dir, { recursive: true });
  // A short name of its own, so a name near the length limit still saves.
  const temp = path.join(dir, `.majarra-${randomUUID()}.tmp`);
  try {
    await writeFile(temp, bytes, { flag: 'wx' });
    if (options.over) await chmod(temp, (await lstat(place.real)).mode & 0o7777);
    if (!(await guard.still(place))) return 'moved';
    if (options.over) {
      return (await moveInto(temp, place.real, { still: () => guard.still(place) })) ? 'done' : 'moved';
    }
    try {
      // A hard link fails when the name exists, so nothing is ever written over.
      await link(temp, place.real);
    } catch (error) {
      const there = await lstat(place.real).then(
        () => true,
        () => false,
      );
      if (there) return 'taken';
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw error;
      // This disk takes no hard links, and the name is free.
      if (!(await moveInto(temp, place.real, { still: () => guard.still(place) }))) return 'moved';
    }
    return 'done';
  } finally {
    await unlink(temp).catch(() => undefined);
  }
}
