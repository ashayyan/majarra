import {
  WORKTREE_DIFF_FILES_MAX,
  WORKTREE_DIFF_LINES_MAX,
  WORKTREE_DIFF_LINE_MAX,
  type DiffFile,
  type DiffHunk,
  type DiffLine,
} from '@majarra/shared';

/**
 * P7-B4: `git diff` output (unified, no colour, `a/` and `b/` prefixes) read into files, hunks and
 * numbered lines for the diff view. Bounded: past the file or line limit it stops and says so,
 * and a very long line is cut, so a huge change never floods the window.
 */

export interface ParseLimits {
  readonly maxFiles?: number;
  readonly maxLines?: number;
  readonly maxLineLength?: number;
}

export interface ParsedDiff {
  readonly files: DiffFile[];
  readonly truncated: boolean;
}

interface Building {
  path: string | null;
  oldPath: string | null;
  headerPath: string | null;
  status: DiffFile['status'];
  binary: boolean;
  renameFrom: string | null;
  renameTo: string | null;
  hunks: DiffHunk[];
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;
const ESCAPES: Readonly<Record<string, number>> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, '\\': 92 };

/** Git's C-style quoting ("a/q\"x", octal bytes for non-ASCII when quotepath is on). */
export function unquoteGitPath(raw: string): string {
  if (!raw.startsWith('"') || !raw.endsWith('"') || raw.length < 2) return raw;
  const inner = raw.slice(1, -1);
  const bytes: number[] = [];
  for (let i = 0; i < inner.length; i += 1) {
    const c = inner[i] as string;
    if (c !== '\\') {
      bytes.push(...Buffer.from(c, 'utf8'));
      continue;
    }
    const next = inner[i + 1] ?? '';
    const octal = /^[0-7]{3}/.exec(inner.slice(i + 1, i + 4));
    if (octal) {
      bytes.push(Number.parseInt(octal[0], 8));
      i += 3;
    } else {
      bytes.push(ESCAPES[next] ?? next.charCodeAt(0));
      i += 1;
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

/** `a/path` or `b/path` (quoted or not) to `path`; `/dev/null` to null. */
function sidePath(raw: string): string | null {
  const trimmed = raw.replace(/\t$/, '');
  if (trimmed === '/dev/null') return null;
  const unquoted = unquoteGitPath(trimmed);
  return unquoted.startsWith('a/') || unquoted.startsWith('b/') ? unquoted.slice(2) : unquoted;
}

/** The path from `diff --git a/P b/P` when both sides name the same file (binary, mode-only). */
function headerPath(rest: string): string | null {
  if (rest.startsWith('"')) {
    const end = rest.indexOf('" ', 1);
    return end === -1 ? null : sidePath(rest.slice(end + 2));
  }
  // "a/" + P + " b/" + P: the two halves are the same length.
  if ((rest.length - 1) % 2 !== 0) return null;
  const half = (rest.length - 1) / 2;
  const a = rest.slice(0, half);
  const b = rest.slice(half + 1);
  if (!a.startsWith('a/') || !b.startsWith('b/') || a.slice(2) !== b.slice(2)) return null;
  return a.slice(2);
}

export function parseUnifiedDiff(text: string, limits: ParseLimits = {}): ParsedDiff {
  const maxFiles = limits.maxFiles ?? WORKTREE_DIFF_FILES_MAX;
  const maxLines = limits.maxLines ?? WORKTREE_DIFF_LINES_MAX;
  const maxLineLength = limits.maxLineLength ?? WORKTREE_DIFF_LINE_MAX;
  const files: DiffFile[] = [];
  let current: Building | null = null;
  let hunk: DiffHunk | null = null;
  let oldNo = 0;
  let newNo = 0;
  let lines = 0;
  let truncated = false;
  let inHeader = false;

  const finish = (): void => {
    if (!current) return;
    const path = current.renameTo ?? current.path ?? current.headerPath;
    if (path !== null) {
      const renamed = current.renameFrom !== null && current.renameTo !== null && current.renameFrom !== current.renameTo;
      files.push({
        path,
        oldPath: renamed ? current.renameFrom : null,
        status: renamed && current.status === 'modified' ? 'renamed' : current.status,
        binary: current.binary,
        hunks: current.hunks,
      });
    }
    current = null;
    hunk = null;
  };

  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) {
      finish();
      if (files.length >= maxFiles) {
        truncated = true;
        break;
      }
      current = {
        path: null,
        oldPath: null,
        headerPath: headerPath(line.slice('diff --git '.length)),
        status: 'modified',
        binary: false,
        renameFrom: null,
        renameTo: null,
        hunks: [],
      };
      inHeader = true;
      continue;
    }
    if (!current) continue;
    const file: Building = current;
    if (inHeader) {
      if (line.startsWith('new file mode')) file.status = 'added';
      else if (line.startsWith('deleted file mode')) file.status = 'deleted';
      else if (line.startsWith('rename from ')) file.renameFrom = unquoteGitPath(line.slice('rename from '.length));
      else if (line.startsWith('rename to ')) file.renameTo = unquoteGitPath(line.slice('rename to '.length));
      else if (line.startsWith('Binary files ') || line === 'GIT binary patch') file.binary = true;
      else if (line.startsWith('--- ')) file.oldPath = sidePath(line.slice(4));
      else if (line.startsWith('+++ ')) file.path = sidePath(line.slice(4)) ?? file.oldPath;
      if (!line.startsWith('@@')) continue;
      inHeader = false;
    }
    const head = HUNK.exec(line);
    if (head) {
      if (lines >= maxLines) {
        truncated = true;
        break;
      }
      hunk = { header: line.slice(0, maxLineLength), lines: [] };
      file.hunks.push(hunk);
      oldNo = Number(head[1]);
      newNo = Number(head[2]);
      continue;
    }
    if (!hunk) continue;
    const mark = line[0];
    if (mark !== ' ' && mark !== '+' && mark !== '-') continue; // "\ No newline at end of file", blank end
    if (lines >= maxLines) {
      truncated = true;
      break;
    }
    const body = line.slice(1, 1 + maxLineLength);
    let entry: DiffLine;
    if (mark === '+') entry = { kind: 'add', text: body, oldNo: null, newNo: newNo++ };
    else if (mark === '-') entry = { kind: 'del', text: body, oldNo: oldNo++, newNo: null };
    else entry = { kind: 'context', text: body, oldNo: oldNo++, newNo: newNo++ };
    hunk.lines.push(entry);
    lines += 1;
  }
  finish();
  return { files, truncated };
}
