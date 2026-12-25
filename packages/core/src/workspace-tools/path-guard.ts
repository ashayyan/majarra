import { readlink, realpath as systemRealpath } from 'node:fs/promises';
import path from 'node:path';

/**
 * Where a path a model asked for really leads. The approval policy compares text, so a link, a
 * short Windows name (`ENV~1`) or a stream (`.env::$DATA`) could show it one file and open another.
 * Every path is resolved here first: the policy, the person's card and the tool then all see the
 * same real place, and `still` checks it once more right before it is used.
 *
 * A path outside the folder is not refused here. It is reported as it is, and the policy's
 * `outside_workspace` floor asks the person.
 */

export type PathProblem = 'bad_name' | 'network_path' | 'unreadable';

export interface PlacedPath {
  /** The absolute path to use: every link and short name on the way is resolved. */
  readonly real: string;
  /** For people and models: from the folder when inside it, else the whole path. */
  readonly shown: string;
  readonly inside: boolean;
  readonly exists: boolean;
}

export interface PathGuard {
  place(asked: string): Promise<{ ok: true; path: PlacedPath } | { ok: false; problem: PathProblem }>;
  /** Resolves again just before use; false when it no longer leads to the same place. */
  still(path: PlacedPath): Promise<boolean>;
}

export interface PathGuardDeps {
  readonly platform?: NodeJS.Platform;
  readonly realpath?: (p: string) => Promise<string>;
  /** Names at the top of the folder that count as outside it, in lower case. */
  readonly without?: ReadonlySet<string>;
}

/** Folders in the bots' workspace that hold other chats' copies and notes. */
export const OTHER_CHATS: ReadonlySet<string> = new Set(['worktrees', 'handovers']);

/** Links that lead to links to nothing, followed by hand before giving up. */
const LINKS_MAX = 40;

const UNC = /^[\\/]{2}/;
const DEVICE_PREFIX = /^(?:[\\/]{2}[?.](?:[\\/]|$)|[\\/]\?\?[\\/])/;
/** Names Windows gives to devices in every folder, with any ending. */
const DEVICE_NAME = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³])$/i;

/** Names Windows opens as something other than what they say. */
function windowsNameProblem(asked: string): PathProblem | null {
  if (DEVICE_PREFIX.test(asked)) return 'bad_name';
  const rest = asked.replace(/^[A-Za-z]:(?=[\\/])/, '');
  for (const part of rest.split(/[\\/]+/)) {
    if (part === '' || part === '.' || part === '..') continue;
    if (/[:<>"|?*]/.test(part) || /[. ]$/.test(part)) return 'bad_name';
    if (DEVICE_NAME.test((part.split('.')[0] ?? '').trimEnd())) return 'bad_name';
  }
  return null;
}

const codeOf = (error: unknown): unknown => (error as NodeJS.ErrnoException | null)?.code;

/** The bots' workspace as one chat may use it. */
export const createWorkspaceGuard = (root: string): PathGuard => createPathGuard(root, { without: OTHER_CHATS });

/** The guard of a chat's folder: its own copy, or the workspace that every chat without one shares. */
export const createChatGuard = (folder: string, workDir: string): PathGuard => (folder === workDir ? createWorkspaceGuard(folder) : createPathGuard(folder));

/** True for a place outside the chat's folder that lies in the copies and notes of the chats. */
export async function isOtherChats(place: PlacedPath, workDir: string): Promise<boolean> {
  if (place.inside) return false;
  const [all, open] = await Promise.all([createPathGuard(workDir).place(place.real), createWorkspaceGuard(workDir).place(place.real)]);
  return all.ok && all.path.inside && !(open.ok && open.path.inside);
}

export function createPathGuard(root: string, deps: PathGuardDeps = {}): PathGuard {
  const win = (deps.platform ?? process.platform) === 'win32';
  const p = win ? path.win32 : path.posix;
  const realpath = deps.realpath ?? systemRealpath;
  const declared = p.resolve(root);
  /** What each placed path resolved to before it was written back under the declared root. */
  const resolved = new WeakMap<PlacedPath, string>();

  /** The path from `base` to `full`, or null when `full` is not under it. */
  const under = (base: string, full: string): string | null => {
    const rel = p.relative(base, full);
    return rel === '..' || rel.startsWith(`..${p.sep}`) || p.isAbsolute(rel) ? null : rel;
  };

  /** Where `full` leads: the deepest part that exists, resolved, and the rest of the path as given. */
  async function follow(full: string): Promise<{ real: string; exists: boolean } | null> {
    let at = full;
    const rest: string[] = [];
    let links = 0;
    for (;;) {
      try {
        return { real: p.join(await realpath(at), ...rest), exists: rest.length === 0 };
      } catch (error) {
        if (codeOf(error) !== 'ENOENT' && codeOf(error) !== 'ENOTDIR') return null;
      }
      const parent = p.dirname(at);
      // A link to something that is not there yet: a write through it would land at its target.
      const target = await readlink(at).catch(() => null);
      if (target !== null) {
        links += 1;
        if (links > LINKS_MAX) return null;
        const from = await realpath(parent).catch(() => null);
        if (from === null) return null;
        at = p.resolve(from, target);
        continue;
      }
      if (parent === at) return null;
      rest.unshift(p.basename(at));
      at = parent;
    }
  }

  async function lookUp(full: string): Promise<{ path: PlacedPath; resolved: string } | PathProblem> {
    const [home, found] = await Promise.all([follow(declared), follow(full)]);
    if (home === null || found === null) return 'unreadable';
    const rel = under(home.real, found.real);
    if (rel === null || deps.without?.has((rel.split(p.sep)[0] ?? '').toLowerCase())) {
      if (win && UNC.test(found.real)) return 'network_path';
      return { path: { real: found.real, shown: found.real, inside: false, exists: found.exists }, resolved: found.real };
    }
    // Written back under the folder as it was named, so the policy's text comparison still matches.
    return { path: { real: p.join(declared, rel), shown: rel === '' ? '.' : rel, inside: true, exists: found.exists }, resolved: found.real };
  }

  return {
    async place(asked) {
      if (asked.includes('\0')) return { ok: false, problem: 'bad_name' };
      const full = p.resolve(declared, asked);
      if (win) {
        const rel = UNC.test(asked) && !DEVICE_PREFIX.test(asked) ? under(declared, full) : asked;
        if (rel === null) return { ok: false, problem: 'network_path' };
        const problem = windowsNameProblem(rel);
        if (problem !== null) return { ok: false, problem };
      }
      const found = await lookUp(full);
      if (typeof found === 'string') return { ok: false, problem: found };
      resolved.set(found.path, found.resolved);
      return { ok: true, path: found.path };
    },
    async still(place) {
      const now = await lookUp(place.real);
      return typeof now !== 'string' && now.path.real === place.real && now.resolved === (resolved.get(place) ?? now.resolved);
    },
  };
}
