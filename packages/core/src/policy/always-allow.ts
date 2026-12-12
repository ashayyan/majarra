import { randomUUID } from 'node:crypto';
import { ALLOW_RULES_MAX, ALLOW_VALUE_MAX, type AllowRule, type AllowRuleEffect, type AllowScope } from '@majarra/shared';

/**
 * Always allow (P12-L2): the narrow scope a step falls in, and the store of rules the person
 * saved from approval cards. Whether a scope may be offered or applied at all is the policy
 * engine's call (spend, passwords, deletes, floors and the rest never are); this file only says
 * what a step's scope is, and refuses the shapes that could not be scoped safely.
 */

/** Tools that run a command line (Claude Code's Bash, and the like). */
const COMMAND_TOOLS = new Set(['bash', 'shell', 'powershell', 'runcommand', 'executecommand', 'terminal']);
const COMMAND_INPUT_KEYS = ['command', 'cmd', 'commandline'];
/** Anything that chains, pipes, redirects or substitutes: such a command is never scoped. */
const UNSAFE_COMMAND = /[;&|`<>\n\r]|\$\(|\$\{/;
const WORD = /^[A-Za-z0-9_][A-Za-z0-9_.\-/:@]*$/;
/** First words that delete or that run anything at all: never a rule. */
const NEVER_COMMANDS = new Set([
  'rm',
  'rmdir',
  'del',
  'erase',
  'rd',
  'remove-item',
  'shred',
  'unlink',
  'format',
  'mkfs',
  'dd',
  'sudo',
  'su',
  'runas',
  'doas',
  'eval',
  'exec',
  'xargs',
  'env',
  'cmd',
  'cmd.exe',
  'powershell',
  'powershell.exe',
  'pwsh',
  'bash',
  'sh',
  'zsh',
  'invoke-expression',
  'iex',
  'start-process',
]);
/** Runners that take a script or a package: a rule needs that second word. */
const RUNNERS = new Set(['node', 'python', 'python3', 'py', 'deno', 'bun', 'ruby', 'perl', 'php', 'npx', 'pnpx', 'dotnet', 'java', 'go', 'cargo']);
/** git subcommands that throw work away or reach other people: never a rule. */
const GIT_NEVER = new Set(['rm', 'clean', 'reset', 'push', 'checkout', 'restore', 'branch', 'tag', 'remote', 'config', 'filter-branch', 'gc', 'stash']);

const lower = (s: string) => s.toLowerCase();

function commandScope(tool: string, command: string): AllowScope | null {
  const text = command.trim();
  if (text === '' || text.length > 4_000 || UNSAFE_COMMAND.test(text)) return null;
  const words = text.split(/\s+/);
  const first = words[0] ?? '';
  if (!WORD.test(first)) return null;
  const name = lower(first.split(/[\\/]/).pop() ?? first);
  if (NEVER_COMMANDS.has(name)) return null;
  const second = words[1];
  const plainSecond = second !== undefined && !second.startsWith('-') && WORD.test(second);
  if (RUNNERS.has(name) && !plainSecond) return null;
  if (name === 'git' && (!plainSecond || GIT_NEVER.has(lower(second)))) return null;
  const value = plainSecond ? `${first} ${second}` : first;
  if (value.length > ALLOW_VALUE_MAX) return null;
  return { kind: 'command', tool, value };
}

function hostOf(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    const host = lower(url.hostname).replace(/\.$/, '');
    return host === '' || host.length > ALLOW_VALUE_MAX ? null : host;
  } catch {
    return null;
  }
}

/**
 * The scope a step falls in, or null when it cannot be scoped safely: a command that chains,
 * pipes or deletes, a runner with no script, a git step that throws work away, a page address
 * that is not http(s), or an input that is not an object.
 */
export function allowScopeFor(tool: string, input: unknown): AllowScope | null {
  if (tool === '' || tool.length > 128) return null;
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return null;
  const fields = input as Record<string, unknown>;
  if (COMMAND_TOOLS.has(lower(tool))) {
    const key = Object.keys(fields).find((k) => COMMAND_INPUT_KEYS.includes(lower(k)));
    const command = key === undefined ? undefined : fields[key];
    return typeof command === 'string' ? commandScope(tool, command) : null;
  }
  if ('url' in fields) {
    const host = hostOf(fields.url);
    return host === null ? null : { kind: 'host', tool, value: host };
  }
  return { kind: 'tool', tool, value: '' };
}

export const sameScope = (a: AllowScope, b: AllowScope): boolean => a.kind === b.kind && a.tool === b.tool && a.value === b.value;

/** Any tool (in a rule's tool) or any bot (in an Ask first rule's botId). */
export const ANY = '*';

/** The first word of a command, as a name: its last path part, lower case (`C:\\x\\Git.exe` is `git.exe`). */
const commandName = (word: string) => lower(word.split(/[\\/]/).pop() ?? word).replace(/\.exe$/, '');

/**
 * Whether an Ask first rule (P12-L4) covers this step. Wider than allowScopeFor on purpose, since
 * an Ask first rule can only make a step ask: a command rule matches any part of a chained or
 * piped command that starts with its words, and a site rule matches the site and its subdomains.
 * The tool `*` stands for any tool, so a site or command rule holds whatever tool the engine names.
 */
export function askRuleMatches(scope: AllowScope, tool: string, input: unknown): boolean {
  if (scope.tool !== ANY && lower(scope.tool) !== lower(tool)) return false;
  if (scope.kind === 'tool') return true;
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return false;
  const fields = input as Record<string, unknown>;
  if (scope.kind === 'host') {
    const host = hostOf(fields.url);
    const want = lower(scope.value);
    return host !== null && (host === want || host.endsWith(`.${want}`));
  }
  const key = Object.keys(fields).find((k) => COMMAND_INPUT_KEYS.includes(lower(k)));
  const command = key === undefined ? undefined : fields[key];
  if (typeof command !== 'string') return false;
  const want = scope.value.trim().split(/\s+/);
  const [wantFirst, ...wantRest] = want;
  if (wantFirst === undefined) return false;
  return command
    .split(/;|&&|\|\||\||&|\n|\r|\$\(|`|\(|\)/)
    .map((part) => part.trim().split(/\s+/))
    .some((words) => {
      const [first, ...rest] = words;
      if (first === undefined || commandName(first) !== commandName(wantFirst)) return false;
      return wantRest.every((w, i) => lower(rest[i] ?? '') === lower(w));
    });
}

/** Where the rules live; main keeps them in a file. Every method may throw: a failure asks. */
export interface AllowRuleStore {
  list(): readonly AllowRule[];
  /** Adds a rule, or returns the one already there; 'full' at ALLOW_RULES_MAX rules of that effect. */
  add(botId: string | null, scope: AllowScope, effect?: AllowRuleEffect): AllowRule | 'full';
  remove(id: string): boolean;
}

/** An in-memory store (tests, and main's file store wraps the same rules). */
export class MemoryAllowRules implements AllowRuleStore {
  #rules: AllowRule[];
  readonly #now: () => Date;
  readonly #newId: () => string;

  constructor(options: { rules?: readonly AllowRule[]; now?: () => Date; newId?: () => string } = {}) {
    const kept: AllowRule[] = [];
    for (const rule of options.rules ?? []) {
      if (kept.filter((r) => r.effect === rule.effect).length < ALLOW_RULES_MAX) kept.push(rule);
    }
    this.#rules = kept;
    this.#now = options.now ?? (() => new Date());
    this.#newId = options.newId ?? (() => randomUUID());
  }

  list(): readonly AllowRule[] {
    return this.#rules.map((r) => ({ ...r, scope: { ...r.scope } }));
  }

  add(botId: string | null, scope: AllowScope, effect: AllowRuleEffect = 'allow'): AllowRule | 'full' {
    const found = this.#rules.find((r) => r.botId === botId && r.effect === effect && sameScope(r.scope, scope));
    if (found) return { ...found, scope: { ...found.scope } };
    if (this.#rules.filter((r) => r.effect === effect).length >= ALLOW_RULES_MAX) return 'full';
    const rule: AllowRule = { id: this.#newId(), botId, scope: { ...scope }, effect, createdAt: this.#now().toISOString() };
    this.#rules = [...this.#rules, rule];
    return { ...rule, scope: { ...scope } };
  }

  remove(id: string): boolean {
    const before = this.#rules.length;
    this.#rules = this.#rules.filter((r) => r.id !== id);
    return this.#rules.length !== before;
  }
}
