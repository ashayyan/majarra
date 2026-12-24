import { createHash } from 'node:crypto';
import type { GodModeCurrency, ParkedKind } from '@majarra/shared';
import { actionClassFor, godScan, isInsideWorkspace, type ApprovalCall } from './approval-policy.js';
import { judgeCommand, judgeFileChange, type FileChange, type Judgement, type Keep } from './command-judge.js';
import type { Shell } from './command-parse.js';
import { withoutExamples, type JudgePlace, type ScriptReader } from './command-paths.js';
import { classifyConnectorCall, connectorTool, toolWords } from './connector-policy.js';
import { callFingerprint } from './earlier-yes.js';
import { godFloorFor, type GodFloor } from './god-floors.js';
import { ownDataTool, writtenCells } from './own-tools.js';

/**
 * Which judge sees which call in God mode. Every kind of tool an engine can ask for has one:
 *
 * - a command: command-judge.ts, in the shell the tool runs it in;
 * - a file read, written, moved or deleted by a tool: the same judge, path by path;
 * - Majarra's browser and this PC: the words that are pressed, typed or opened;
 * - a connected app: what its name and its server say it does (connector-policy.ts);
 * - Majarra's own tools: listed by name below;
 * - anything else waits for the person.
 *
 * The floors (god-floors.ts) are looked at before all of it, on every call. This file counts and
 * keeps nothing: god-mode.ts does.
 */

export type StepVerdict =
  /** `sent`: it reaches other people, so the report lists it. `pass`: it uses up an open pay pass. */
  | { readonly do: 'go'; readonly sent?: true; readonly pass?: true; readonly spend?: { readonly amount: number; readonly currency: GodModeCurrency } }
  | { readonly do: 'snapshot'; readonly copies: readonly Keep[]; readonly keeps?: readonly string[] }
  | { readonly do: 'send_back'; readonly note: string }
  | { readonly do: 'park'; readonly kind: ParkedKind; readonly why: string }
  | { readonly do: 'refuse'; readonly floor: GodFloor };

export interface StepJudgement {
  readonly verdict: StepVerdict;
  /** The scripts that were read, as command-judge.ts gives them. */
  readonly hashes: ReadonlyMap<string, string>;
}

export interface StepContext {
  /** Where the chat's commands run and its files are; null when that cannot be told. */
  readonly place: JudgePlace | null;
  readonly reader: ScriptReader;
  /** What is left of the cap. */
  readonly left: number;
  readonly currency: GodModeCurrency;
  /** A counted purchase opened one pay button in the browser. */
  readonly passOpen: boolean;
  /** A connected app that can pay is there. */
  readonly paymentReady: boolean;
}

const NOTHING: ReadonlyMap<string, string> = new Map();
const says = (verdict: StepVerdict): StepJudgement => ({ verdict, hashes: NOTHING });
const GO = says({ do: 'go' });
const back = (note: string): StepJudgement => says({ do: 'send_back', note });
const park = (kind: ParkedKind, why: string): StepJudgement => says({ do: 'park', kind, why });

export const NO_PLACE = 'Majarra cannot tell which folder this chat works in, so it cannot check this step.';
const NO_COMMAND = 'Majarra cannot read the command of this step.';
const NO_PATH = 'Name the file this step is about, with its whole path.';
const NO_ENV = 'Set the variables in the command itself, so Majarra can read them.';
const WHICH_SHELL = 'Majarra cannot tell which shell runs this, and it means different things in each. Start it with bash -c, powershell -Command or cmd /c.';
const WIDER = 'Majarra does not widen what the engine may touch in God mode. Do the step itself, and it is judged on its own.';
const TERMINAL = 'A command typed into a window cannot be checked. Run it with your command tool instead.';

const norm = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, '');
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// ---------------------------------------------------------------- commands

/** Reads what a command that is running prints, or ends it. */
const ABOUT_A_COMMAND = new Set(['bashoutput', 'killshell']);
const LINE_KEYS = new Set(['command', 'cmd', 'script', 'commandline']);
const CWD_KEYS = new Set(['cwd', 'workdir', 'workingdirectory', 'directory', 'dir']);
/** It starts with the shell it is for. */
const NAMES_ITS_SHELL = /^\s*("[^"]*|'[^']*|\S*?)(bash|zsh|sh|dash|powershell|pwsh|cmd)(\.exe)?["']?\s+(-|\/[ck]\b)/i;
/** Real money: Stripe's program works in test mode unless it is told otherwise. */
const LIVE_MONEY = /\bstripe\b[^\n;|&]*--live\b|\b[sr]k_live_/i;

const quoted = (word: string): string => (/^[\w@%+=:,./\\-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`);

interface Line {
  readonly text: string;
  readonly cwd: string | null;
  /** It came as a list of words, joined the way a posix shell reads them. */
  readonly words: boolean;
}

/** The command of a shell call; a string says why there is none to read. */
function lineOf(input: unknown): Line | string {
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

const isWindows = (place: JudgePlace): boolean => /^([a-z]:|\\\\)/i.test(place.folder);
const whole = (path: string, place: JudgePlace): string =>
  /^([a-z]:[\\/]|[\\/~])/i.test(path) ? path : `${place.folder}${isWindows(place) ? '\\' : '/'}${path}`;

/** The shells that may read the line: one when it is known, else each that the PC could use. */
function shellsFor(tool: string, line: Line, place: JudgePlace): readonly Shell[] {
  const t = norm(tool);
  if (t === 'powershell') return ['powershell'];
  if (!isWindows(place) || t === 'bash') return ['posix'];
  return line.words || NAMES_ITS_SHELL.test(line.text) ? ['posix'] : ['powershell', 'posix', 'cmd'];
}

const RANK = { go: 0, snapshot: 1, send_back: 2, park: 3, refuse: 4 } as const;

/** The strictest of the answers, with every script that was read and every copy that was asked for. */
function strictest(all: readonly Judgement[]): StepJudgement {
  const hashes = new Map(all.flatMap((j) => [...j.hashes]));
  const worst = all.reduce((a, b) => (RANK[b.verdict.do] > RANK[a.verdict.do] ? b : a)).verdict;
  if (worst.do === 'park') return { verdict: { do: 'park', kind: 'step', why: worst.why }, hashes };
  if (worst.do !== 'snapshot') return { verdict: worst, hashes };
  const copies = new Map<Keep['of'], Set<string>>();
  const keeps = new Set<string>();
  for (const { verdict } of all) {
    if (verdict.do !== 'snapshot') continue;
    for (const { of, paths } of verdict.copies) copies.set(of, new Set([...(copies.get(of) ?? []), ...paths]));
    for (const name of verdict.keeps ?? []) keeps.add(name);
  }
  return {
    verdict: { do: 'snapshot', copies: [...copies].map(([of, paths]) => ({ of, paths: [...paths] })), ...(keeps.size > 0 && { keeps: [...keeps] }) },
    hashes,
  };
}

async function command(call: ApprovalCall, ctx: StepContext): Promise<StepJudgement> {
  if (ABOUT_A_COMMAND.has(norm(call.tool))) return GO;
  const line = lineOf(call.input);
  if (typeof line === 'string') return back(line);
  const { place, reader } = ctx;
  if (place === null) return park('step', NO_PLACE);
  if (LIVE_MONEY.test(line.text)) return park('payment', 'This command moves real money, and Majarra cannot read how much.');
  const cwd = line.cwd === null ? place.folder : whole(line.cwd, place);
  const all = await Promise.all(shellsFor(call.tool, line, place).map((shell) => judgeCommand(line.text, { ...place, shell }, reader, cwd)));
  const answer = strictest(all);
  return all.length > 1 && answer.verdict.do === 'send_back' && all.some((j) => j.verdict.do !== 'send_back')
    ? { ...answer, verdict: { do: 'send_back', note: WHICH_SHELL } }
    : answer;
}

// ---------------------------------------------------------------- files

const READS_A_FILE = new Set(['read', 'readfile', 'notebookread']);
const READS_ALL = new Set(['grep']);
const LISTS = new Set(['glob', 'ls', 'listfiles', 'listdir']);
const DELETES = new Set(['deletefile']);
const PATH_FIELD = /(paths?|files?|dir|directory|folder|uri|source|src|destination|dest|target|locations?)$|^(from|to)$/;
/** Fields of a file tool that hold text and look like a place by their name. */
const NOT_A_PATH = new Set(['oldstring', 'newstring', 'oldtext', 'newtext', 'newsource', 'content', 'text', 'edits', 'old', 'new', 'name']);

const fileUri = (value: string): string => {
  if (!/^file:\/\//i.test(value)) return value;
  const rest = value.slice('file://'.length);
  try {
    return decodeURIComponent(/^\/[a-z]:/i.test(rest) ? rest.slice(1) : rest);
  } catch {
    return rest;
  }
};

/** Every path a file tool names, in any of the shapes the engines send. */
function pathsOf(input: unknown, also?: string): string[] {
  const out: string[] = [];
  const walk = (value: unknown, key: string, depth: number): void => {
    if (depth > 4) return;
    if (typeof value === 'string') {
      if (key === also || (!NOT_A_PATH.has(norm(key)) && PATH_FIELD.test(norm(key)))) out.push(fileUri(value));
    } else if (Array.isArray(value)) for (const v of value) walk(v, key, depth + 1);
    else if (isRecord(value)) for (const [k, v] of Object.entries(value)) if (!NOT_A_PATH.has(norm(k))) walk(v, k, depth + 1);
  };
  walk(input, 'path', 0);
  return out.filter((path) => path.trim() !== '');
}

/** One of a list of changes that says it deletes its file (Codex: `kind` as a word or as `{ type }`). */
const deletes = (change: unknown): boolean => {
  const kind = isRecord(change) ? change['kind'] : undefined;
  return kind === 'delete' || (isRecord(kind) && kind['type'] === 'delete');
};

async function files(changes: readonly FileChange[], ctx: StepContext): Promise<StepJudgement> {
  const { place, reader } = ctx;
  if (changes.length === 0) return GO;
  if (place === null) return park('step', NO_PLACE);
  const home = (path: string): string => path.replace(/^~(?=$|[\\/])/, () => place.home);
  return strictest(await Promise.all(changes.map((change) => judgeFileChange({ ...change, path: home(change.path) }, { ...place, shell: isWindows(place) ? 'powershell' : 'posix' }, reader))));
}

function reading(call: ApprovalCall, ctx: StepContext): Promise<StepJudgement> | StepJudgement {
  const t = norm(call.tool);
  const paths = pathsOf(call.input, t === 'glob' ? 'pattern' : undefined);
  if (paths.length === 0 && READS_A_FILE.has(t)) return back(NO_PATH);
  return files((paths.length === 0 ? ['.'] : paths).map((path) => ({ do: 'read', path, deep: READS_ALL.has(t) })), ctx);
}

function writing(call: ApprovalCall, ctx: StepContext): Promise<StepJudgement> | StepJudgement {
  const paths = pathsOf(call.input);
  if (paths.length === 0) return back(NO_PATH);
  const gone = isRecord(call.input) && Array.isArray(call.input['changes']) ? call.input['changes'].filter(deletes).flatMap((change) => pathsOf(change)) : [];
  if (gone.length > 0) return files(paths.map((path) => (gone.includes(path) ? { do: 'delete', path, bin: false } : { do: 'write', path, text: null })), ctx);
  if (DELETES.has(norm(call.tool))) return files(paths.map((path) => ({ do: 'delete', path, bin: false })), ctx);
  const content = isRecord(call.input) ? call.input['content'] : undefined;
  const text = typeof content === 'string' && paths.length === 1 ? content : null;
  return files(paths.map((path) => ({ do: 'write', path, text })), ctx);
}

// ---------------------------------------------------------------- the browser and this PC

const BROWSER = 'mcp__majarra__web_browser__';
const PC = 'mcp__majarra__pc_control__';
const PAY_WORDS =
  /\b(pay|pay[\s_-]?now|buy|buy[\s_-]?now|purchase|checkout|check[\s_-]?out|place[\s_-]?order|order[\s_-]?now|complete[\s_-]?(order|purchase)|confirm[\s_-]?(order|purchase|payment)|subscribe)\b|ادفع|الدفع|اشتر|إتمام الطلب|تأكيد الطلب|إتمام الشراء/i;
const POST_WORDS = /\b(send|post|publish|tweet|reply|submit)\b/i;
const GONE_WORDS =
  /\b(delete|remove|destroy)[\s_-]+(this[\s_-]+)?(account|repository|repo|project|database|workspace|organi[sz]ation|site|domain|server)\b|\b(delete|erase)[\s_-]+(forever|permanently)\b|\bpermanently[\s_-]+delete\b/i;
/** Programs that run what is typed into them. */
const RUNS_WHAT_IS_TYPED = /^(cmd|powershell|powershell_ise|pwsh|wt|windowsterminal|openconsole|conhost|bash|sh|zsh|wsl|ubuntu|debian|git-bash|mintty|python\w*|py|node|ssh|putty|run|rundll32|wscript|cscript|mshta)$/;

function browser(call: ApprovalCall, ctx: StepContext): StepJudgement {
  if (!/(click|press|submit|tap)$/i.test(call.tool)) return GO;
  const words = godScan.strings(call.input).map(({ value }) => value);
  if (words.some((w) => PAY_WORDS.test(w))) return ctx.passOpen ? says({ do: 'go', pass: true }) : park('payment', 'This button pays, and no purchase within the cap was counted for it.');
  if (words.some((w) => GONE_WORDS.test(w))) return park('step', 'This button deletes something for good.');
  return words.some((w) => POST_WORDS.test(w)) ? says({ do: 'go', sent: true }) : GO;
}

async function thisPc(call: ApprovalCall, ctx: StepContext): Promise<StepJudgement> {
  if (ctx.place?.kind === 'server') return park('step', 'This session works on another computer, not in the apps of this PC.');
  const input = isRecord(call.input) ? call.input : {};
  const does = call.tool.slice(PC.length);
  const app = typeof input['app'] === 'string' ? input['app'].trim().toLowerCase().replace(/^.*[\\/]/, '').replace(/\.exe$/, '') : '';
  if (does === 'open' && RUNS_WHAT_IS_TYPED.test(app)) return back(TERMINAL);
  if (does === 'key' && typeof input['key'] === 'string' && /(^|\+)(win|meta|super|cmd)(\+|$)/i.test(input['key'])) return back(TERMINAL);
  // A terminal may be in front already: what no command may do is not typed either.
  if (does === 'type' && typeof input['text'] === 'string' && ctx.place !== null) {
    for (const shell of ['powershell', 'posix', 'cmd'] as const) {
      const { verdict } = await judgeCommand(input['text'], { ...ctx.place, shell }, ctx.reader);
      if (verdict.do === 'refuse') return says(verdict);
    }
  }
  return GO;
}

// ---------------------------------------------------------------- connected apps

/** The amount a paying call names, in its units, with its currency when it says one; null when none is readable. */
export function spendAmount(input: unknown): { readonly amount: number; readonly currency: string | null } | null {
  if (!isRecord(input)) return null;
  let amount: number | null = null;
  let currency: string | null = null;
  for (const [key, raw] of Object.entries(input)) {
    const k = key.toLowerCase();
    if (/^(currency|currency_code|currencycode|curr)$/.test(k) && typeof raw === 'string' && /^[a-z]{3}$/i.test(raw.trim())) {
      currency = raw.trim().toUpperCase();
      continue;
    }
    if (!/(amount|total|price|sum)/.test(k) || amount !== null) continue;
    const n = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isFinite(n) || n < 0) continue;
    amount = /(cents|minor)/.test(k) ? n / 100 : n;
  }
  return amount === null ? null : { amount, currency };
}

function paying(call: ApprovalCall, ctx: StepContext): StepJudgement {
  if (!ctx.paymentReady) return park('payment', 'No connected app can pay.');
  const spend = spendAmount(call.input);
  if (spend === null) return park('payment', 'Majarra cannot read how much this costs.');
  if (spend.currency !== null && spend.currency !== ctx.currency) return park('payment', `This is in ${spend.currency}, and the cap is in ${ctx.currency}.`);
  if (Math.round(spend.amount * 100) > Math.round(ctx.left * 100)) return park('payment', `This costs ${String(spend.amount)} ${ctx.currency}, more than the ${String(ctx.left)} ${ctx.currency} left of the cap.`);
  return says({ do: 'go', spend: { amount: spend.amount, currency: ctx.currency } });
}

/** A delete that can be taken back in the app itself. */
const TO_THE_TRASH = /^(trash|archive)$/;

/** A file of this computer from outside the job folder, by the way its address is written. */
async function strangeFile(input: unknown, ctx: StepContext): Promise<boolean> {
  const { place } = ctx;
  for (const { key, value } of godScan.strings(input)) {
    const path = fileUri(value.trim());
    const here = /^([a-z]:[\\/]|\\\\|~|%\w+%|\$env:|\$\{?home)/i.test(path) || path !== value.trim() || (/^(file|path|attachment)/i.test(key) && path.startsWith('/') && place?.kind === 'pc' && !isWindows(place));
    if (!here || path.includes('\n')) continue;
    // The app runs on this PC, so a server's job folder is no folder of its own.
    if (place === null || place.kind === 'server') return true;
    const real = await ctx.reader.real(path);
    if (real === null || ![path, real].every((p) => isInsideWorkspace(p, [place.folder]))) return true;
  }
  return false;
}

async function app(call: ApprovalCall, name: string, ctx: StepContext): Promise<StepJudgement> {
  const does = actionClassFor(call, null)?.cls;
  if (does === 'spend') return paying(call, ctx);
  const kind = classifyConnectorCall(name, call.input, call.hints, call.trustHints === true);
  if (kind === 'read') return GO;
  if (kind === 'unknown') return park('step', 'Majarra cannot tell what this tool of a connected app does.');
  if (kind === 'destructive' && !toolWords(name).some((w) => TO_THE_TRASH.test(w))) return park('step', 'This deletes something for good in a connected app.');
  if (await strangeFile(call.input, ctx)) return park('step', 'This would send a file from outside the job folder.');
  return kind === 'send' || does === 'send' || does === 'publish' ? says({ do: 'go', sent: true }) : GO;
}

// ---------------------------------------------------------------- Majarra's own tools and the rest

/** Majarra's own tools that touch no file of the person, reach nobody outside and cannot pay. */
const OWN = new Set(
  [
    'team__delegate team__handoff team__pass_browser web_research__search web_research__read_pages pictures__generate pictures__edit',
    'design__save_figma_frame design__save_figma_variables design__save_canva_design meetings__record meetings__decisions meetings__series',
    'skills__use skills__find code__repo_map search_output memory session_search',
  ]
    .join(' ')
    .split(' ')
    .map((name) => `mcp__majarra__${name}`),
);
/** Our own tools that open or write one file in the chat's folder. */
const OWN_READERS = new Set(['mcp__majarra__sheets__read', 'mcp__majarra__documents__read']);
/** An engine's own tools that change nothing. */
const HARMLESS = new Set(['todowrite', 'askuserquestion', 'webfetch', 'websearch', 'think']);
/** Would let later steps run without asking. */
const WIDENS = new Set(['requestpermissions', 'switchmode', 'exitplanmode']);

/** A sheet or a document of ours: the file it writes, and the CSV files it takes rows from. */
function ourFile(input: unknown, ctx: StepContext): Promise<StepJudgement> {
  const changes: FileChange[] = [];
  if (isRecord(input) && typeof input['path'] === 'string') changes.push({ do: 'write', path: input['path'], text: null });
  const sheets = isRecord(input) && Array.isArray(input['sheets']) ? input['sheets'] : [];
  for (const sheet of sheets) if (isRecord(sheet) && typeof sheet['csv'] === 'string') changes.push({ do: 'read', path: sheet['csv'], deep: false });
  return files(changes, ctx);
}

/** The call as the floors read it: a file that only holds the names of keys is no key file. */
function forFloors(call: ApprovalCall): ApprovalCall {
  const walk = (value: unknown, depth: number): unknown => {
    if (typeof value === 'string') return withoutExamples(value);
    if (depth > 8) return value;
    if (Array.isArray(value)) return value.map((v) => walk(v, depth + 1));
    return isRecord(value) ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v, depth + 1)])) : value;
  };
  return { ...call, input: walk(call.input, 0) };
}

/** What a chat that God mode covers may do with this call. */
export async function judgeStep(call: ApprovalCall, ctx: StepContext): Promise<StepJudgement> {
  // Nothing of the step was seen, so nothing of it can be judged.
  if (call.input === undefined) return park('step', 'Majarra did not see what this step would do.');
  if (ownDataTool(call.tool)) return GO;
  const t = norm(call.tool);
  const connector = connectorTool(call.tool);
  const shell = connector === null && godScan.isShell(call.tool);
  // The command judge looks at the floors itself, word by word and path by path.
  if (!(shell && ctx.place !== null)) {
    const floor = godFloorFor(forFloors(call));
    if (floor !== null) return says({ do: 'refuse', floor });
  }
  if (shell) return command(call, ctx);
  if (connector !== null) {
    if (OWN.has(call.tool)) return GO;
    if (OWN_READERS.has(call.tool)) return files(pathsOf(call.input).map((path) => ({ do: 'read', path, deep: false })), ctx);
    if (writtenCells(call.tool) !== null) return ourFile(call.input, ctx);
    if (call.tool.startsWith(BROWSER)) return browser(call, ctx);
    if (call.tool.startsWith(PC)) return thisPc(call, ctx);
    return app(call, connector.name, ctx);
  }
  if (READS_A_FILE.has(t) || READS_ALL.has(t) || LISTS.has(t)) return reading(call, ctx);
  if (godScan.isWrite(call.tool)) return writing(call, ctx);
  if (HARMLESS.has(t)) return GO;
  if (WIDENS.has(t)) return back(WIDER);
  return park('step', 'Majarra does not know this tool, so it cannot tell what it would do.');
}

/**
 * The exact step: the call, the folder it works in and every script it opens. An Allow once holds
 * for this and nothing else. Null: the call cannot be written down.
 */
export function stepFingerprint(call: ApprovalCall, place: JudgePlace | null, hashes: ReadonlyMap<string, string>): string | null {
  const exact = callFingerprint(call.tool, call.input);
  if (exact === null) return null;
  const scripts = [...hashes].sort(([a], [b]) => (a < b ? -1 : 1));
  return createHash('sha256').update(JSON.stringify([exact, place?.kind ?? null, place?.folder ?? null, scripts])).digest('hex');
}
