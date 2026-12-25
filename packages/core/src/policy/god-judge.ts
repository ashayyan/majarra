import { createHash } from 'node:crypto';
import { godScan, type ApprovalCall } from './approval-policy.js';
import { judgeCommand, type FileChange } from './command-judge.js';
import { withoutExamples, type JudgePlace } from './command-paths.js';
import { connectorTool } from './connector-policy.js';
import { callFingerprint } from './earlier-yes.js';
import { app } from './god-apps.js';
import { browser } from './god-browser.js';
import { inApp } from './god-pc.js';
import { godFloorFor, holdsCardNumber } from './god-floors.js';
import { back, files, GO, NO_PLACE, park, pathsOf, says, strictest, type StepContext, type StepJudgement } from './god-verdict.js';
import { ownDataTool, writtenCells } from './own-tools.js';
import { ABOUT_A_COMMAND, isRecord, lineOf, norm, shellsFor, whole } from './step-commands.js';

/**
 * Which judge sees which call in God mode. Every kind of tool an engine can ask for has one:
 *
 * - a command: command-judge.ts, in the shell the tool runs it in;
 * - a file read, written, moved or deleted by a tool: the same judge, path by path;
 * - Majarra's browser and this PC: the words that are pressed, typed or opened (god-browser.ts);
 * - a connected app: what its name and its server say it does, and what its input would run, pay,
 *   change or send (god-apps.ts);
 * - Majarra's own tools: listed by name below;
 * - anything else waits for the person.
 *
 * The floors (god-floors.ts) are looked at before all of it, on every call. This file counts and
 * keeps nothing: god-mode.ts does.
 */

const NO_PATH = 'Name the file this step is about, with its whole path.';
const WHICH_SHELL = 'Majarra cannot tell which shell runs this, and it means different things in each. Start it with bash -c, powershell -Command or cmd /c.';
const WIDER = 'Majarra does not widen what the engine may touch in God mode. Do the step itself, and it is judged on its own.';
const TERMINAL = 'A command typed into a window cannot be checked. Run it with your command tool instead.';

// ---------------------------------------------------------------- commands

/** Real money: Stripe's program works in test mode unless it is told otherwise. */
const LIVE_MONEY = /\bstripe\b[^\n;|&]*--live\b|\b[sr]k_live_/i;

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

/** One of a list of changes that deletes its file (codex-mapper.ts). */
const deletes = (change: unknown): boolean => isRecord(change) && change['kind'] === 'delete';

function reading(call: ApprovalCall, ctx: StepContext): Promise<StepJudgement> | StepJudgement {
  const t = norm(call.tool);
  const paths = pathsOf(call.input);
  if (paths.length === 0 && READS_A_FILE.has(t)) return back(NO_PATH);
  if (paths.length === 0) paths.push('.');
  // A pattern of file names leads anywhere too, from the folder it is given with.
  const names = isRecord(call.input) && !READS_A_FILE.has(t) ? (READS_ALL.has(t) ? ['glob', 'include'] : ['pattern', 'glob', 'include']).flatMap((key) => (isRecord(call.input) ? call.input[key] : undefined) ?? []) : [];
  const patterns = names.filter((name): name is string => typeof name === 'string' && name.trim() !== '');
  const found = patterns.flatMap((name) => (/^([a-z]:[\\/]|[\\/~])/i.test(name) ? [name] : paths.map((path) => `${path}/${name}`)));
  // What is searched is all that stands under the last folder the pattern names.
  const folders = READS_ALL.has(t) ? found.map((name) => name.replace(/[^\\/]*[*?[{][\s\S]*$/, '') || '.') : found;
  return files([...paths, ...folders].map((path) => ({ do: 'read', path, deep: READS_ALL.has(t) })), ctx);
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
/** Programs that run what is typed into them. */
const RUNS_WHAT_IS_TYPED = /^(cmd|powershell|powershell_ise|pwsh|wt|windowsterminal|openconsole|conhost|bash|sh|zsh|wsl|ubuntu|debian|git-bash|mintty|python\w*|py|node|ssh|putty|run|rundll32|wscript|cscript|mshta)$/;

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
  return inApp(call, does, ctx);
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
/**
 * Puts saved secrets in a .env file by their names. Its input reads like a key file, and it checks
 * the folder, git and the names itself (secrets/env-writer.ts).
 */
const WRITES_ENV = 'mcp__majarra__secrets__write_env';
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
  if (call.tool === WRITES_ENV) return godScan.strings(call.input).some(({ value }) => holdsCardNumber(value)) ? says({ do: 'refuse', floor: 'card_number' }) : GO;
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
    return app(call, connector, ctx);
  }
  if (READS_A_FILE.has(t) || READS_ALL.has(t) || LISTS.has(t)) return reading(call, ctx);
  if (godScan.isWrite(call.tool)) return writing(call, ctx);
  if (HARMLESS.has(t)) return GO;
  if (WIDENS.has(t)) return back(WIDER);
  return park('step', 'Majarra does not know this tool, so it cannot tell what it would do.');
}

/**
 * The exact step: the call, the folder it works in, every script it opens and the button it presses
 * as it was read. An Allow once holds for this and nothing else. Null: the call cannot be written down.
 */
export function stepFingerprint(call: ApprovalCall, place: JudgePlace | null, hashes: ReadonlyMap<string, string>): string | null {
  const exact = callFingerprint(call.tool, call.input);
  if (exact === null) return null;
  const scripts = [...hashes].sort(([a], [b]) => (a < b ? -1 : 1));
  return createHash('sha256').update(JSON.stringify([exact, place?.kind ?? null, place?.folder ?? null, scripts])).digest('hex');
}
