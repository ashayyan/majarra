import { type JudgePlace } from './command-paths.js';
import type { Shell } from './command-parse.js';

/** The commands a call would run, for God mode's judge and for the rules of the person. */

export const norm = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, '');
export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export const NO_COMMAND = 'Majarra cannot read the command of this step.';
const NO_ENV = 'Set the variables in the command itself, so Majarra can read them.';

/** Reads what a command that is running prints, or ends it. */
export const ABOUT_A_COMMAND = new Set(['bashoutput', 'killshell']);
const LINE_KEYS = new Set(['command', 'cmd', 'script', 'commandline']);
const CWD_KEYS = new Set(['cwd', 'workdir', 'workingdirectory', 'directory', 'dir']);
/** It starts with the shell it is for. */
const NAMES_ITS_SHELL = /^\s*("[^"]*|'[^']*|\S*?)(bash|zsh|sh|dash|powershell|pwsh|cmd)(\.exe)?["']?\s+(-|\/[ck]\b)/i;

const quoted = (word: string): string => (/^[\w@%+=:,./\\-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`);

export interface Line {
  readonly text: string;
  readonly cwd: string | null;
  /** It came as a list of words, joined the way a posix shell reads them. */
  readonly words: boolean;
}

/** The command of a shell call; a string says why there is none to read. */
export function lineOf(input: unknown): Line | string {
  if (typeof input === 'string') return { text: input, cwd: null, words: false };
  if (!isRecord(input)) return NO_COMMAND;
  let text: string | null = null;
  let words = false;
  let cwd: string | null = null;
  for (const [key, value] of Object.entries(input)) {
    const k = norm(key);
    if (LINE_KEYS.has(k) && (typeof value === 'string' || Array.isArray(value))) {
      if (text !== null) return NO_COMMAND;
      if (typeof value === 'string') text = value;
      else if (value.every((v) => typeof v === 'string')) {
        text = value.map(quoted).join(' ');
        words = true;
      } else return NO_COMMAND;
    } else if (CWD_KEYS.has(k) && typeof value === 'string' && value.trim() !== '') cwd = value;
    else if ((k === 'env' || k === 'environment') && isRecord(value) && Object.keys(value).length > 0) return NO_ENV;
  }
  if (text === null || text.trim() === '') return NO_COMMAND;
  const args = input['args'] ?? input['arguments'];
  if (Array.isArray(args)) {
    if (!args.every((v) => typeof v === 'string')) return NO_COMMAND;
    text = [text, ...args.map(quoted)].join(' ');
    words = true;
  }
  return { text, cwd, words };
}

/** What an app was asked to run or to change on a computer or in a database. */
export type Asked =
  | { readonly as: 'command'; readonly line: Line | string }
  | { readonly as: 'sql'; readonly text: string }
  | { readonly as: 'code' };

const LISTS_OF_LINES = new Set(['commands', 'cmds', 'shellcommand', 'shellcommands', 'bashcommand', 'terminalcommand']);
const SQL_KEYS = new Set(['sql', 'sqlquery', 'sqlstatement', 'rawsql', 'statement', 'statements']);
const QUERY_KEYS = new Set(['query', 'queries', 'q']);
const CODE_KEYS = new Set(['code', 'javascript', 'python', 'expression', 'function', 'sourcecode']);
const RUNS_CODE = /^(run|exec|execute|eval|evaluate|interpreter|repl)$/;
const SQL_APP = /^(sql|db|database|postgres|postgresql|mysql|mariadb|sqlite|supabase|bigquery|snowflake|redshift|clickhouse|duckdb|neon|planetscale|mssql|d1|warehouse)$/;
const SQL_TEXT = /\b(drop|truncate|alter|create)\s+(table|database|schema|view|index|role|user|function|policy|type|extension)\b|\btruncate\s+\w|\bdelete\s+from\b|\bupdate\s+\S+\s+set\b|\binsert\s+into\b|\bselect\b[\s\S]*\bfrom\b|\b(grant|revoke)\s+\w+/i;

/** Every command, SQL and code in the input of an app's tool, whatever the app calls itself. */
export function askedOf(words: readonly string[], input: unknown): Asked[] {
  const out: Asked[] = [];
  const walk = (value: unknown, depth: number): void => {
    if (depth > 5) return;
    if (Array.isArray(value)) for (const v of value) walk(v, depth + 1);
    if (!isRecord(value)) return;
    if (Object.keys(value).some((key) => LINE_KEYS.has(norm(key)) && value[key] !== null)) out.push({ as: 'command', line: lineOf(value) });
    for (const [key, inner] of Object.entries(value)) {
      const k = norm(key);
      const texts = (Array.isArray(inner) ? inner : [inner]).filter((v): v is string => typeof v === 'string' && v.trim() !== '');
      if (LISTS_OF_LINES.has(k)) out.push(...texts.map((text): Asked => ({ as: 'command', line: { text, cwd: null, words: false } })));
      else if (SQL_KEYS.has(k) || (QUERY_KEYS.has(k) && (words.some((w) => SQL_APP.test(w)) || texts.some((text) => SQL_TEXT.test(text))))) out.push(...texts.map((text): Asked => ({ as: 'sql', text })));
      else if (CODE_KEYS.has(k) && texts.length > 0 && words.some((w) => RUNS_CODE.test(w))) out.push({ as: 'code' });
      walk(inner, depth + 1);
    }
  };
  walk(input, 0);
  return out;
}

export const isWindows = (place: JudgePlace): boolean => /^([a-z]:|\\\\)/i.test(place.folder);
export const whole = (path: string, place: JudgePlace): string =>
  /^([a-z]:[\\/]|[\\/~])/i.test(path) ? path : `${place.folder}${isWindows(place) ? '\\' : '/'}${path}`;

/** The shells that may read the line: one when it is known, else each that the PC could use. */
export function shellsFor(tool: string, line: Line, place: JudgePlace): readonly Shell[] {
  const t = norm(tool);
  if (t === 'powershell') return ['powershell'];
  if (!isWindows(place) || t === 'bash') return ['posix'];
  return line.words || NAMES_ITS_SHELL.test(line.text) ? ['posix'] : ['powershell', 'posix', 'cmd'];
}
