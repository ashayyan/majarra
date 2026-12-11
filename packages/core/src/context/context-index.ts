import { estimateTokens } from './token-estimate.js';

/**
 * The exact things a running summary must never paraphrase (P2-B4, Hermes' "anchor index"):
 * ids, file paths and error lines are pulled out of the folded messages with regexes before any
 * model runs, so the guarantee does not depend on the model. Decisions come from the model's
 * DECISIONS section (no regex can find a decision).
 */
export interface ContextIndex {
  /** UUIDs, commit hashes, tagged ids (run_01H…, P2-B4, claude-opus-5-5), CONSTANT_CODES, errno codes, #refs, URLs. */
  readonly ids: readonly string[];
  /** Absolute, home, relative and Windows paths, and bare file names with a known extension. */
  readonly paths: readonly string[];
  /** Whole lines that read as an error, trimmed; lines over ERROR_LINE_MAX_CHARS are cut. */
  readonly errors: readonly string[];
  /** One line per decision, from the summary model. */
  readonly decisions: readonly string[];
}

/** Longest error line kept; longer ones are cut with an ellipsis (a stack dump is not one line). */
export const ERROR_LINE_MAX_CHARS = 400;

export const emptyIndex = (): ContextIndex => ({ ids: [], paths: [], errors: [], decisions: [] });

const URL_RE = /\bhttps?:\/\/[^\s<>"'`]+/g;
const UUID_RE = /\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/g;
const WINDOWS_PATH_RE = /(?<![\w])[A-Za-z]:\\(?:[^\\\s"'<>|*?]+\\)*[^\\\s"'<>|*?]*/g;
/** `/a/b`, `~/a`, `./a`, `../a`: an absolute or anchored path. */
const ANCHORED_PATH_RE = /(?<![\w.:/~-])(?:~|\.{1,2})?\/[\w.@+-]+(?:\/[\w.@+-]+)*\/?/g;
/** `a/b/c` or `a/b.ts`: three segments, or two with a file extension. */
const RELATIVE_PATH_RE = /(?<![\w.:/~@-])[\w.@+-]+(?:\/[\w.@+-]+)+/g;
const FILE_EXTENSIONS =
  'ts|tsx|mts|cts|js|jsx|mjs|cjs|json|jsonl|md|mdx|py|rs|go|java|kt|swift|c|h|cc|cpp|hpp|cs|rb|php|sh|ps1|bat|cmd|' +
  'yml|yaml|toml|ini|cfg|conf|env|sql|db|sqlite|html|css|scss|txt|log|lock|xml|csv|tsv|proto|vue|svelte|dart|zig|lua';
const FILE_NAME_RE = new RegExp(`(?<![\\w./\\\\-])[\\w-]+(?:\\.[\\w-]+)*\\.(?:${FILE_EXTENSIONS})(?![\\w/])`, 'g');
const HAS_EXTENSION_RE = new RegExp(`\\.(?:${FILE_EXTENSIONS})$`);

/** A git-style hash: 7-64 lower-case hex characters with at least one digit and one letter. */
const HEX_RE = /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,64}\b/g;
/** `run_01HZ`, `P2-B4`, `claude-opus-5-5`: letters first, joined by `_` or `-`, with a digit somewhere. */
const TAGGED_ID_RE = /(?<![\w-])[A-Za-z][A-Za-z0-9]*(?:[_-][A-Za-z0-9]+)+(?![\w-])/g;
/** `ENGINE_CRASHED`, `RATE_LIMITED`. */
const CONSTANT_RE = /(?<![\w])[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+(?![\w])/g;
const ERRNO_RE =
  /\b(?:ENOENT|EACCES|EPERM|EEXIST|ENOTDIR|EISDIR|ENOTEMPTY|EBUSY|EMFILE|ENOSPC|EPIPE|EAGAIN|EINVAL|ECONNREFUSED|ECONNRESET|ECONNABORTED|ETIMEDOUT|EADDRINUSE|EADDRNOTAVAIL|EHOSTUNREACH|ENOTFOUND|ELIFECYCLE|ERESOLVE|EINTEGRITY)\b/g;
const REF_RE = /(?<![\w&#])#\d+\b/g;

const ERROR_LINE_RE =
  /\b(?:error|errors|exception|traceback|fatal|panic|panicked|failed|failure|fail|cannot|can't|denied|refused|not found|no such file|segmentation fault|exit code|exited with|errno|undefined is not|is not a function|timed out)\b|\bERR!|\b(?:ENOENT|EACCES|EPERM|ECONNREFUSED|ETIMEDOUT)\b|خطأ|فشل|تعذر|تعذّر/i;

/** Trailing sentence punctuation is not part of a path or URL. */
const trimTail = (s: string): string => s.replace(/[.,;:!?)\]}'"]+$/u, '');

/** Replace each match with spaces of the same length, so later patterns cannot see inside it. */
function take(text: string, re: RegExp, out: string[], keep: (m: string) => string | null = (m) => m): string {
  return text.replace(re, (m) => {
    const value = keep(m);
    if (value !== null && value !== '') out.push(value);
    return ' '.repeat(m.length);
  });
}

function isRelativePath(m: string): boolean {
  const segments = m.split('/').filter((s) => s !== '');
  if (segments.length < 2 || !segments.every((s) => /[A-Za-z]/.test(s))) return false;
  return segments.length >= 3 || HAS_EXTENSION_RE.test(m);
}

/** The ids, paths and error lines in `texts`, each listed once, in first-seen order. */
export function extractIndex(texts: readonly string[]): ContextIndex {
  const ids: string[] = [];
  const paths: string[] = [];
  const errors: string[] = [];
  for (const raw of texts) {
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed !== '' && ERROR_LINE_RE.test(trimmed)) {
        errors.push(trimmed.length > ERROR_LINE_MAX_CHARS ? `${trimmed.slice(0, ERROR_LINE_MAX_CHARS)}…` : trimmed);
      }
    }
    let text = raw;
    text = take(text, URL_RE, ids, (m) => trimTail(m));
    text = take(text, UUID_RE, ids);
    text = take(text, WINDOWS_PATH_RE, paths, (m) => trimTail(m));
    text = take(text, ANCHORED_PATH_RE, paths, (m) => {
      const p = trimTail(m);
      // A lone `/` or `~/` is not a path.
      return /[A-Za-z0-9]/.test(p) ? p : null;
    });
    text = take(text, RELATIVE_PATH_RE, paths, (m) => {
      const p = trimTail(m);
      return isRelativePath(p) ? p : null;
    });
    text = take(text, FILE_NAME_RE, paths);
    text = take(text, ERRNO_RE, ids);
    text = take(text, CONSTANT_RE, ids);
    text = take(text, TAGGED_ID_RE, ids, (m) => (/\d/.test(m) ? m : null));
    text = take(text, HEX_RE, ids);
    take(text, REF_RE, ids);
  }
  return { ids: unique(ids), paths: unique(paths), errors: unique(errors), decisions: [] };
}

const unique = (list: readonly string[]): string[] => [...new Set(list)];

const tokensOf = (index: ContextIndex): number => estimateTokens(JSON.stringify(index));

/**
 * `older` then `newer`, each entry once. With `maxTokens`, the oldest entries of the largest
 * list are dropped first until the index (as JSON) fits.
 */
export function mergeIndex(older: ContextIndex, newer: ContextIndex, maxTokens?: number): ContextIndex {
  const merged = {
    ids: unique([...older.ids, ...newer.ids]),
    paths: unique([...older.paths, ...newer.paths]),
    errors: unique([...older.errors, ...newer.errors]),
    decisions: unique([...older.decisions, ...newer.decisions]),
  };
  if (maxTokens === undefined) return merged;
  let tokens = tokensOf(merged);
  while (tokens > maxTokens) {
    const lists = [merged.errors, merged.ids, merged.paths, merged.decisions];
    const largest = lists.reduce((a, b) => (estimateTokens(JSON.stringify(b)) > estimateTokens(JSON.stringify(a)) ? b : a));
    const dropped = largest.shift();
    if (dropped === undefined) break;
    // Each dropped entry frees at least its own text; recount only now and then.
    tokens -= Math.max(1, estimateTokens(JSON.stringify(dropped)) - 1);
    if (tokens <= maxTokens) tokens = tokensOf(merged);
  }
  return merged;
}
