import { actionClassFor, godScan, isInsideWorkspace, type ApprovalCall } from './approval-policy.js';
import { judgeCommand, judgeSql, type FileChange, type Judgement } from './command-judge.js';
import type { JudgePlace, ScriptReader } from './command-paths.js';
import { classifyConnectorCall, toolWords } from './connector-policy.js';
import { files, fileUri, GO, park, pathsOf, says, type StepContext, type StepJudgement } from './god-verdict.js';
import { opensTool } from './pay-pass.js';
import { spendAmount } from './spend-amount.js';
import { askedOf, isRecord, isWindows, norm, shellsFor, whole, type Line } from './step-commands.js';

/**
 * Tools of connected apps in God mode. What the name says is only the start: an app can run
 * commands and SQL, change files of this PC, pay, or send a file away, whatever its tool is called.
 */

/** Paid again and again, whatever the call says about the first time. */
const PAID_AGAIN = /^(subscribe|subscriptions?|recurring|memberships?|install?ments?|autopay|autorenew)$/;

/** Things that are written down: a sum in one of them is a note about money, and none that is paid. */
const RECORD =
  /^(rows?|cells?|records?|sheets?|spreadsheets?|tables?|documents?|docs?|pages?|notes?|tasks?|issues?|tickets?|deals?|opportunit(y|ies)|leads?|contacts?|expenses?|invoices?|estimates?|products?|prices?|listings?|variants?|reports?|calendar|events?|fields?|propert(y|ies)|columns?|entr(y|ies)|items?|databases?|objects?|lines?|charts?|dashboards?|files?|metrics?|values?|formulas?|slides?|blocks?|cards?|projects?|goals?|inventory|catalog(ue)?|collections?|budgets?|transactions?|journals?|ledgers?|accounts?|compan(y|ies)|customers?|reminders?|receipts?|comments?|messages?|emails?|drafts?)$/;
const NOTES = /^(create|new|add|insert|append|write|update|edit|modify|change|set|put|patch|upsert|save|import|upload|log|record|batch|bulk|draft|generate|calculate|convert|format|send|post|reply)$/;
const JOINS = /^(to|in|on|a|an|the|of|from|for|with|by|and|notion|google|excel|airtable|hubspot|salesforce|jira|linear|trello|slack|gmail|quickbooks|xero|shopify|stripe)$/;
/** `append_row`, `update_deal`, `create_invoice`: every word of the name says that something is written down. */
const keepsRecords = (words: readonly string[]): boolean => {
  const rest = words.filter((w) => !JOINS.test(w));
  return rest.some((w) => NOTES.test(w)) && rest.some((w) => RECORD.test(w)) && rest.every((w) => NOTES.test(w) || RECORD.test(w));
};

function paying(call: ApprovalCall, { server, name }: { readonly server: string; readonly name: string }, ctx: StepContext): StepJudgement {
  if (toolWords(name).some((w) => PAID_AGAIN.test(w))) return park('payment', 'This is paid again and again, so Majarra cannot tell the whole sum.');
  if (ctx.approved && opensTool(ctx.approved, server, call.input, ctx.currency)) return says({ do: 'go', approved: true });
  if (!ctx.paymentReady) return park('payment', 'No connected app can pay.');
  const spend = spendAmount(call.input);
  if (spend === null) return park('payment', 'Majarra cannot read how much this costs.');
  if (spend.unsure !== undefined) return park('payment', spend.unsure);
  if (spend.currency !== null && spend.currency !== ctx.currency) return park('payment', `This is in ${spend.currency}, and the cap is in ${ctx.currency}.`);
  if (Math.round(spend.amount * 100) > Math.round(ctx.left * 100)) return park('payment', `This costs ${String(spend.amount)} ${ctx.currency}, more than the ${String(ctx.left)} ${ctx.currency} left of the cap.`);
  return says({ do: 'go', spend: { amount: spend.amount, currency: ctx.currency } });
}

// ---------------------------------------------------------------- commands, SQL and code

const SOMEWHERE = 'This app runs a command, and Majarra cannot tell on which computer or in which folder.';
const ANY_CODE = 'This app runs code, and Majarra cannot tell on which computer or what it can reach there.';

/** Only what reads goes: where an app runs a command is not known, so nothing can be copied first. */
function onlyReads(all: readonly Judgement[], otherwise: string): StepJudgement {
  const refused = all.find(({ verdict }) => verdict.do === 'refuse');
  if (refused?.verdict.do === 'refuse') return says(refused.verdict);
  return all.every(({ verdict, class: row }) => verdict.do === 'go' && row === 1) ? GO : park('step', otherwise);
}

async function runs(line: Line | string, tool: string, ctx: StepContext): Promise<StepJudgement> {
  if (typeof line === 'string') return park('step', line);
  const { place, reader } = ctx;
  if (place === null) return park('step', SOMEWHERE);
  const cwd = line.cwd === null ? place.folder : whole(line.cwd, place);
  return onlyReads(await Promise.all(shellsFor(tool, line, place).map((shell) => judgeCommand(line.text, { ...place, shell }, reader, cwd))), SOMEWHERE);
}

const NOWHERE: JudgePlace = { kind: 'server', shell: 'posix', home: '/home/x', folder: '/x', temp: [], ownApp: [] };
const EMPTY: ScriptReader = { read: () => Promise.resolve({ problem: 'missing' }), real: (path) => Promise.resolve(path) };

/** The answer for what the app would run, or null when it runs nothing. */
async function asked(name: string, input: unknown, ctx: StepContext): Promise<StepJudgement | null> {
  const all = askedOf(toolWords(name), input);
  if (all.length === 0) return null;
  let read = GO;
  for (const one of all) {
    const said =
      one.as === 'command' ? await runs(one.line, name, ctx) : one.as === 'code' ? park('step', ANY_CODE) : onlyReads([await judgeSql(one.text, NOWHERE, EMPTY)], 'This changes or deletes data in a database.');
    if (said.verdict.do === 'refuse') return said;
    if (said.verdict.do !== 'go') read = said;
  }
  return read;
}

/** What a new container could reach of this computer. */
function container(input: unknown): boolean {
  const reaches = (value: unknown, depth: number): boolean => {
    if (depth > 4) return false;
    if (Array.isArray(value)) return value.some((v) => reaches(v, depth + 1));
    if (!isRecord(value)) return false;
    return Object.entries(value).some(([name, inner]) => {
      const key = norm(name);
      if (/^(volumes?|binds?|mounts?|devices?)$/.test(key)) return /[/\\~]/.test(JSON.stringify(inner));
      if (/^(privileged|capadd|securityopt)$/.test(key)) return inner !== false && inner !== null && !(Array.isArray(inner) && inner.length === 0);
      if (/^(networkmode|network|pidmode|pid|ipcmode|usernsmode)$/.test(key)) return inner === 'host';
      return reaches(inner, depth + 1);
    });
  };
  return reaches(input, 0);
}

// ---------------------------------------------------------------- files

/** Apps that work on the files of this PC, by their own name. */
const ON_THIS_PC = /^(filesystem|filesystems|files|fs|desktop|commander|computer|local|localhost|disk|shell|terminal|powershell|bash|finder|explorer)$/;
const REMOVES = /^(delete|remove|rm|rmdir|unlink|trash|erase|purge|clean|wipe)$/;
const MOVES = /^(move|rename|mv)$/;
const COMES_FROM = /^(source|src|from|old\w*|path|file|sourcepath|frompath)$/;

/** The answer of the file judge for an app of this PC, or null when it names no file. */
async function pcFiles(server: string, name: string, reads: boolean, input: unknown, ctx: StepContext): Promise<StepJudgement | null> {
  if (!toolWords(server).some((w) => ON_THIS_PC.test(w))) return null;
  const paths = pathsOf(input);
  if (paths.length === 0) return null;
  if (ctx.place?.kind === 'server') return park('step', 'This works on the files of this PC, and this session works on another computer.');
  const words = toolWords(name);
  const sources = isRecord(input) ? new Set(pathsOf(Object.fromEntries(Object.entries(input).filter(([key]) => COMES_FROM.test(norm(key)))))) : new Set<string>();
  return files(
    paths.map((path): FileChange => {
      if (reads) return { do: 'read', path, deep: words.some((w) => /^(search|grep|find|tree|multiple|contents?)$/.test(w)) };
      if (words.some((w) => REMOVES.test(w)) || (words.some((w) => MOVES.test(w)) && sources.has(path))) return { do: 'delete', path, bin: false };
      return { do: 'write', path, text: null };
    }),
    ctx,
  );
}

/** Written the way only this kind of computer writes a place. */
const WINDOWS_PATH = /^([a-z]:[\\/]|\\\\|~([\\/]|$)|%\w+%|\$env:|\$\{?home)/i;
const POSIX_HOME = /^\/(home|users|root|etc|var|tmp|opt|srv|mnt|media|private|usr|volumes|run|proc)(\/|$)/i;
const PLACE_KEY = /(path|file|attachment|folder|dir|directory|upload|local|src|source|media|document|image)/i;
const LOOKED_AT_MAX = 300;

/** A file of this computer from outside the job folder, whatever field it stands in. */
async function strangeFile(input: unknown, ctx: StepContext): Promise<boolean> {
  const { place } = ctx;
  // The apps run on this PC, so a server's job folder is no folder of theirs.
  const pc = place?.kind === 'pc' ? { place, reader: ctx.reader } : (ctx.appsAt ?? null);
  const own = place?.kind === 'pc' ? [place.folder] : [];
  let looked = 0;
  for (const { key, value } of godScan.strings(input)) {
    const said = value.trim();
    const path = fileUri(said);
    if (path === '' || path.length > 1_000 || path.includes('\n') || /^(https?|mailto|data):/i.test(path)) continue;
    const climbs = /^\.\.?[\\/]/.test(path) && /(^|[\\/])\.\.([\\/]|$)/.test(path);
    const posix = path.startsWith('/') && (pc === null || !isWindows(pc.place)) && (POSIX_HOME.test(path) || (pc !== null && (PLACE_KEY.test(key) || isInsideWorkspace(path, [pc.place.home]))));
    const local = WINDOWS_PATH.test(path) || path !== said || climbs || posix;
    if (pc === null) {
      if (local) return true;
      continue;
    }
    // A name with no folder and no ending is a word, unless its field says that it is a file.
    if (!local && !/[\\/]|\.\w{1,8}$/.test(path) && !PLACE_KEY.test(key)) continue;
    const at = path.replace(/^~(?=$|[\\/])/, () => pc.place.home);
    const whereTo = whole(at, pc.place);
    const real = await pc.reader.real(whereTo);
    if (real !== null && [isInsideWorkspace(whereTo, own), isInsideWorkspace(real, own)].every(Boolean)) continue;
    if (local) return true;
    if (++looked > LOOKED_AT_MAX) return true;
    const found = await pc.reader.read(whereTo);
    if (!('problem' in found) || found.problem !== 'missing') return true;
  }
  return false;
}

// ---------------------------------------------------------------- the whole call

/** A delete that can be taken back in the app itself. */
const TO_THE_TRASH = /^(trash|archive)$/;

export async function app(call: ApprovalCall, { server, name }: { readonly server: string; readonly name: string }, ctx: StepContext): Promise<StepJudgement> {
  const does = actionClassFor(call, null)?.cls;
  const ran = await asked(name, call.input, ctx);
  if (ran !== null && ran.verdict.do !== 'go') return ran;
  const kind = classifyConnectorCall(name, call.input, call.hints, call.trustHints === true);
  const paidFor = kind !== 'read' && kind !== 'destructive' && !keepsRecords(toolWords(name)) && spendAmount(call.input) !== null;
  if (does === 'spend' || paidFor) return paying(call, { server, name }, ctx);
  if (kind !== 'read' && container(call.input)) return park('step', 'This gives a container a part of the computer it runs on.');
  const changes = await pcFiles(server, name, kind === 'read', call.input, ctx);
  if (changes !== null && changes.verdict.do !== 'go') return changes;
  if (kind === 'read') return GO;
  if (kind === 'unknown' && ran === null) return park('step', 'Majarra cannot tell what this tool of a connected app does.');
  if (kind === 'destructive' && changes === null && !toolWords(name).some((w) => TO_THE_TRASH.test(w))) return park('step', 'This deletes something for good in a connected app.');
  if (changes === null && (await strangeFile(call.input, ctx))) return park('step', 'This would send a file from outside the job folder.');
  return kind === 'send' || does === 'send' || does === 'publish' ? says({ do: 'go', sent: true }) : GO;
}
