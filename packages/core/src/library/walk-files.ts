import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';

export interface FoundFile {
  readonly path: string;
  /** From the folder, with forward slashes. */
  readonly rel: string;
  readonly bytes: number;
  readonly mtimeMs: number;
}
export interface WalkOptions {
  /** Most files looked at. */
  readonly max: number;
  /** Only files with such a name are looked at. */
  readonly named?: RegExp;
  readonly signal?: AbortSignal;
}

/** Folders in the bots' workspace that hold other chats' copies and notes. */
const OTHERS = new Set(['worktrees', 'handovers']);

/**
 * The files in a folder and below it. Links are not followed, and hidden entries, `node_modules`
 * and the folders where the bots' workspace keeps other chats' files are left out.
 */
export async function walkFiles(root: string, { max, named, signal }: WalkOptions): Promise<{ readonly files: readonly FoundFile[]; readonly more: boolean }> {
  const files: FoundFile[] = [];
  const folders = [''];
  let looked = 0;
  for (let folder = folders.shift(); folder !== undefined; folder = folders.shift()) {
    const entries = await readdir(path.join(root, folder), { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (signal?.aborted) return { files, more: true };
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const rel = folder === '' ? entry.name : `${folder}/${entry.name}`;
      if (entry.isDirectory()) {
        if (folder !== '' || !OTHERS.has(entry.name)) folders.push(rel);
        continue;
      }
      if (!entry.isFile() || (named && !named.test(entry.name))) continue;
      if (looked === max) return { files, more: true };
      looked++;
      const full = path.join(root, rel);
      const stat = await lstat(full).catch(() => null);
      if (stat?.isFile()) files.push({ path: full, rel, bytes: stat.size, mtimeMs: stat.mtimeMs });
    }
  }
  return { files, more: false };
}
