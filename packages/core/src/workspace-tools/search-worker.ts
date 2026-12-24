import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';

/**
 * Glob and Grep off the main thread, so a slow pattern or a big folder never freezes the app:
 * search.ts ends this thread at the time limit or on cancel. It walks the folder, sends the names
 * it found, waits to hear which of them it may open, and sends the lines that match. Which files
 * may be opened is the policy's question, so it is not answered here.
 *
 * Built to a file of its own (`search-worker.cjs`), and run as it is by the tests, so it imports
 * nothing but node's own modules.
 */

export interface SearchJob {
  readonly folder: string;
  /** Names already chosen (a search in one file); null walks the folder. */
  readonly names: readonly string[] | null;
  readonly glob: string | null;
  /** Names at the top of the folder that are left out, in lower case. */
  readonly without: readonly string[];
  readonly fileBytesMax: number;
  readonly linesMax: number;
}
/** What to look for, and in which of the names sent. */
export interface GrepOrder {
  readonly pattern: string;
  readonly ignoreCase: boolean;
  readonly names: readonly string[];
}
export interface FoundLine {
  readonly name: string;
  readonly n: number;
  readonly text: string;
}
export type SearchReply =
  /** `cut`: the folder holds more files than the walk takes. */
  | { readonly kind: 'names'; readonly names: readonly string[]; readonly cut: boolean }
  | { readonly kind: 'lines'; readonly lines: readonly FoundLine[] }
  | { readonly kind: 'done'; readonly tooBig: number; readonly more: boolean };

const ENTRIES_MAX = 100_000;
const SKIPPED_FOLDERS = new Set(['.git', 'node_modules']);
const LINE_CHARS = 300;
/** Characters shown before the match when a long line is cut. */
const LINE_LEAD = 80;
const BINARY_PROBE = 8_192;
const NO_LINKS = (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
const foldsCase = process.platform === 'win32' || process.platform === 'darwin';

/** `*`, `?`, `**`, `[ab]` and `{a,b}`. A pattern with no slash matches the name in any folder. */
function globPattern(glob: string): RegExp {
  let g = (path.sep === '\\' ? glob.replace(/\\/g, '/') : glob).replace(/^(?:\.\/)+/, '');
  if (!g.includes('/')) g = `**/${g}`;
  if (g.endsWith('/')) g += '**';
  let out = '';
  let braces = 0;
  for (let i = 0; i < g.length; i += 1) {
    const c = g.charAt(i);
    const set = c === '[' ? /^\[([!^]?)(\]?[^\]/]*)\]/.exec(g.slice(i)) : null;
    if (g.startsWith('**/', i) && (i === 0 || g.charAt(i - 1) === '/')) {
      out += '(?:[^/]+/)*';
      i += 2;
    } else if (c === '*') {
      while (g.charAt(i + 1) === '*') i += 1;
      out += g.slice(0, i + 1).endsWith('/**') || g.slice(0, i + 1) === '**' ? '.*' : '[^/]*';
    } else if (c === '?') out += '[^/]';
    else if (set) {
      out += `[${set[1] ? '^/' : ''}${(set[2] ?? '').replace(/[\\\]^[]/g, '\\$&')}]`;
      i += set[0].length - 1;
    } else if (c === '{' && g.indexOf('}', i) !== -1) {
      out += '(?:';
      braces += 1;
    } else if (c === '}' && braces > 0) {
      out += ')';
      braces -= 1;
    } else if (c === ',' && braces > 0) out += '|';
    else out += c.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
  }
  return new RegExp(`^${out}${')'.repeat(braces)}$`, foldsCase ? 'i' : '');
}

/** Files under the folder that fit the glob, newest first, with `/` between folders. Links are left out. */
function walk({ folder, glob, without }: SearchJob): { names: string[]; cut: boolean } {
  const fits = glob === null ? null : globPattern(glob);
  const found: { name: string; at: number }[] = [];
  const queue = [''];
  let entries = 0;
  for (let dir = queue.pop(); dir !== undefined; dir = queue.pop()) {
    let items;
    try {
      items = readdirSync(path.join(folder, dir), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const item of items) {
      if (dir === '' && without.includes(item.name.toLowerCase())) continue;
      entries += 1;
      if (entries > ENTRIES_MAX) break;
      const name = dir === '' ? item.name : `${dir}/${item.name}`;
      if (item.isDirectory() && !SKIPPED_FOLDERS.has(item.name)) queue.push(name);
      if (!item.isFile() || (fits !== null && !fits.test(name))) continue;
      try {
        found.push({ name, at: lstatSync(path.join(folder, name)).mtimeMs });
      } catch {
        // Gone since it was listed.
      }
    }
    if (entries > ENTRIES_MAX) break;
  }
  found.sort((a, b) => b.at - a.at || (a.name < b.name ? -1 : 1));
  return { names: found.map((f) => f.name), cut: entries > ENTRIES_MAX };
}

/**
 * Whether the open file is the one at this path. A folder on the way can become a link after the
 * walk, and be itself again a moment later: Linux knows where an open file lies, and elsewhere it
 * must be the very file at that path.
 */
function liesAt(fd: number, file: string): boolean {
  if (process.platform === 'linux') return readlinkSync(`/proc/self/fd/${String(fd)}`) === file;
  const opened = fstatSync(fd, { bigint: true });
  const there = statSync(file, { bigint: true });
  return realpathSync.native(file) === file && opened.dev === there.dev && opened.ino === there.ino;
}

/** The file's bytes; null when it is a link, not a text file, or leads out of the folder. */
function readText(home: string, name: string, max: number): string | 'too_big' | null {
  const file = path.join(home, name);
  let fd: number | undefined;
  try {
    fd = openSync(file, constants.O_RDONLY | NO_LINKS);
    const look = fstatSync(fd);
    if (!look.isFile() || !liesAt(fd, file)) return null;
    if (look.size > max) return 'too_big';
    const bytes = readFileSync(fd);
    return bytes.subarray(0, BINARY_PROBE).includes(0) ? null : bytes.toString('utf8');
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function shownLine(line: string, at: number): string {
  if (line.length <= LINE_CHARS) return line;
  const from = Math.max(0, at - LINE_LEAD);
  const to = from + LINE_CHARS;
  return `${from > 0 ? '…' : ''}${line.slice(from, to)}${to < line.length ? '…' : ''}`;
}

const port = parentPort;
if (port) {
  const job = workerData as SearchJob;
  const send = (reply: SearchReply): void => port.postMessage(reply);

  port.on('message', (order: GrepOrder) => {
    const wanted = new RegExp(order.pattern, order.ignoreCase ? 'i' : '');
    const home = realpathSync.native(job.folder);
    let left = job.linesMax;
    let tooBig = 0;
    for (const name of order.names) {
      const text = readText(home, name, job.fileBytesMax);
      if (text === 'too_big') tooBig += 1;
      if (text === null || text === 'too_big') continue;
      const lines: FoundLine[] = [];
      const all = text.split(/\r?\n/);
      for (let i = 0; i < all.length; i += 1) {
        const hit = wanted.exec(all[i] ?? '');
        if (hit === null || (i === all.length - 1 && all[i] === '')) continue;
        if (left === 0) {
          send({ kind: 'lines', lines });
          send({ kind: 'done', tooBig, more: true });
          return;
        }
        left -= 1;
        lines.push({ name, n: i + 1, text: shownLine(all[i] ?? '', hit.index) });
      }
      if (lines.length > 0) send({ kind: 'lines', lines });
    }
    send({ kind: 'done', tooBig, more: false });
  });

  send(job.names !== null ? { kind: 'names', names: job.names, cut: false } : { kind: 'names', ...walk(job) });
}
