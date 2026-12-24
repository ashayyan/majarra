import { homedir, tmpdir } from 'node:os';
import type { AllowScope } from '@majarra/shared';
import { ANY } from './always-allow.js';
import { godScan, type ApprovalCall } from './approval-policy.js';
import { textOnly } from './command-classes.js';
import { startsOf, type Started } from './command-judge.js';
import { GIT_HEAD } from './command-net.js';
import { HOLE, type Arg } from './command-parse.js';
import { Options } from './command-table.js';
import { connectorTool, toolWords } from './connector-policy.js';
import { readerHere, type GodPlace } from './god-places.js';
import { ABOUT_A_COMMAND, askedOf, lineOf, norm, shellsFor, whole, type Line } from './step-commands.js';

/**
 * Whether an Ask first or Never rule of the person (P12-L4) covers a step. A rule for a command is
 * held against what the step really starts, as the command judge reads it: through wrappers, inner
 * shells, scripts of the project and options before the verb. A rule for a site is held against
 * every address in the step. What cannot be read is covered, since such a rule only ever asks or
 * refuses. An Always allow rule is matched elsewhere, and as narrowly as it was saved.
 */

export type Covered = 'yes' | 'unread' | 'no';

/** What a step starts, read once for all the rules; the place is asked for only when it is needed. */
export class StepReading {
  readonly #call: ApprovalCall;
  readonly #placeOf: () => Promise<GodPlace | null>;
  #started: Promise<readonly Started[]> | undefined;

  constructor(call: ApprovalCall, placeOf: () => Promise<GodPlace | null>) {
    this.#call = call;
    this.#placeOf = placeOf;
  }

  get call(): ApprovalCall {
    return this.#call;
  }

  started(): Promise<readonly Started[]> {
    return (this.#started ??= this.#read());
  }

  async #read(): Promise<readonly Started[]> {
    const { tool, input } = this.#call;
    const typed = tool === TYPES && typeof input === 'object' && input !== null ? (input as Record<string, unknown>)['text'] : undefined;
    const lines = typeof typed === 'string' ? [{ text: typed, cwd: null, words: false }] : linesOf(this.#call);
    if (lines.length === 0) return [];
    const at = await this.#placeOf();
    const out: Started[] = [];
    for (const line of lines) {
      if (typeof line === 'string' || at === null) {
        out.push({ starts: [], texts: [], unread: true });
        continue;
      }
      const { place, reader } = at;
      const cwd = line.cwd === null ? place.folder : whole(line.cwd, place);
      for (const shell of shellsFor(tool, line, place)) {
        const started = await startsOf(line.text, { ...place, shell }, reader, cwd);
        // Most of what is typed is no command at all.
        out.push(typeof typed === 'string' ? { ...started, unread: false } : started);
      }
    }
    return out;
  }
}

const TYPES = 'mcp__majarra__pc_control__type';

function linesOf({ tool, input }: ApprovalCall): (Line | string)[] {
  const connector = connectorTool(tool);
  if (connector !== null) return askedOf(toolWords(connector.name), input).flatMap((one) => (one.as === 'command' ? [one.line] : []));
  if (input === undefined || !godScan.isShell(tool) || ABOUT_A_COMMAND.has(norm(tool))) return [];
  return [lineOf(input)];
}

/** This PC, for a chat whose place nothing else knows. */
export function placeHere(folder: string | undefined): GodPlace | null {
  if (folder === undefined) return null;
  return { place: { kind: 'pc', shell: /^([a-z]:|\\\\)/i.test(folder) ? 'powershell' : 'posix', home: homedir(), folder, temp: [tmpdir()], ownApp: [] }, reader: readerHere };
}

export async function ruleCovers(scope: AllowScope, step: StepReading): Promise<Covered> {
  const { tool, input } = step.call;
  if (scope.tool !== ANY && scope.tool.toLowerCase() !== tool.toLowerCase()) return 'no';
  if (scope.kind === 'tool') return 'yes';
  if (input === undefined) return 'no';
  if (scope.kind === 'host' && inInput(scope.value, step.call)) return 'yes';
  const started = await step.started();
  const all = started.flatMap(({ starts, texts }) => (scope.kind === 'host' ? [siteIn(scope.value, starts, texts)] : starts.map((start) => commandIs(scope.value, start))));
  if (all.includes('yes')) return 'yes';
  return all.includes('unread') || started.some(({ unread }) => unread) ? 'unread' : 'no';
}

// ---------------------------------------------------------------- commands

/** The name of a program: its last path part, without the ending Windows gives it. */
const programName = (word: string): string => (word.split(/[\\/]/).pop() ?? word).toLowerCase().replace(/\.(exe|cmd|bat|com)$/, '');
const letters = (word: string): readonly string[] => (/^-[A-Za-z]+$/.test(word) ? [...word.slice(1)] : []);

/** Whether this start is the command of the rule: the same program, and its words in their order. Options may stand between them. */
function commandIs(rule: string, start: readonly Arg[]): Covered {
  const [program, ...wanted] = rule.trim().split(/\s+/);
  const [first, ...rest] = start;
  if (program === undefined || program === '' || first === undefined) return 'no';
  if (!first.known) return 'unread';
  const name = programName(first.text);
  if (name !== programName(program)) return 'no';
  const args = name === 'git' ? new Options(rest, GIT_HEAD, true).rest : rest;
  const flags = args.filter((a) => a.text.startsWith('-'));
  const short = new Set(flags.flatMap((a) => letters(a.text)));
  let unread = false;
  let at = 0;
  for (const want of wanted) {
    const word = want.toLowerCase();
    if (word.startsWith('-')) {
      const cluster = letters(want);
      if (flags.some((a) => a.text.toLowerCase() === word || a.text.toLowerCase().startsWith(`${word}=`)) || (cluster.length > 0 && cluster.every((letter) => short.has(letter)))) continue;
      if (args.some((a) => !a.known)) unread = true;
      else return 'no';
      continue;
    }
    for (; ; at++) {
      const arg = args[at];
      if (arg === undefined) return unread ? 'unread' : 'no';
      if (!arg.known || arg.glob) {
        unread = true;
        break;
      }
      if (arg.text.toLowerCase() === word) break;
      // A word right after an option may belong to it.
      if (!arg.text.startsWith('-') && !(args[at - 1]?.text.startsWith('-') === true && !args[at - 1]?.text.includes('='))) return unread ? 'unread' : 'no';
    }
    at++;
  }
  return unread ? 'unread' : 'yes';
}

// ---------------------------------------------------------------- sites

function hostOf(address: string): string | null {
  try {
    const host = new URL(address).hostname.toLowerCase().replace(/\.$/, '');
    return host === '' ? null : host;
  } catch {
    return null;
  }
}

const isSite = (site: string, host: string | null): boolean => host !== null && (host === site || host.endsWith(`.${site}`));
const ADDRESS = /[a-z][a-z0-9+.-]*:(?:\/|\\)+[^\s"'`<>|]+/gi;
/** `bank.example/pay`, `me@bank.example:22`. */
const BARE = /^(?:[^\s@/]+@)?([\w-]+(?:\.[\w-]+)+)\.?(?=[:/?#]|$)/;

const names = (site: string, text: string): boolean => (text.match(ADDRESS) ?? []).some((address) => isSite(site, hostOf(address)));
const namesBare = (site: string, text: string): boolean => names(site, text) || isSite(site, BARE.exec(text.trim())?.[1]?.toLowerCase() ?? null);

/** Tools that write down what they are given and open nothing. */
const WRITES_DOWN = new Set(['todowrite', 'askuserquestion', 'think', 'exitplanmode']);
const SITE_KEY = /(url|uri|link|href|host|hostname|domain|site|website|address|origin|endpoint)s?$/i;

function inInput(value: string, { tool, input }: ApprovalCall): boolean {
  if (godScan.isWrite(tool) || WRITES_DOWN.has(norm(tool))) return false;
  const site = value.toLowerCase();
  return godScan.strings(input).some(({ key, value: text }) => (SITE_KEY.test(key) ? namesBare(site, text) : names(site, text)));
}

/** The start of an address that is not known. */
const HIDDEN_ADDRESS = new RegExp(`^(\\w+:\\/\\/)?[^/?#\\s]*${HOLE}`);

function siteIn(value: string, starts: readonly (readonly Arg[])[], texts: readonly string[]): Covered {
  const site = value.toLowerCase();
  if (texts.some((text) => names(site, text))) return 'yes';
  let hidden = false;
  for (const [program, ...args] of starts) {
    if (program === undefined || (textOnly(programName(program.text)) && programName(program.text) !== 'git')) continue;
    for (const { text } of args) {
      if (namesBare(site, text.replace(/^--?[\w-]+=/, ''))) return 'yes';
      if (OPENS_SITES.test(programName(program.text)) && !text.startsWith('-') && HIDDEN_ADDRESS.test(text)) hidden = true;
    }
  }
  return hidden ? 'unread' : 'no';
}

const OPENS_SITES = /^(curl|wget|http|https|xh|httpie|iwr|irm|invoke-webrequest|invoke-restmethod|aria2c|axel|open|xdg-open|start|start-process|explorer|ssh|scp|sftp|ftp|nc|ncat|netcat|telnet|lynx|links|w3m)$/;
