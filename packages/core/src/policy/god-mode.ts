import { randomUUID } from 'node:crypto';
import {
  GOD_MODE_CAP_MAX,
  godPhraseMatches,
  type GodModeCurrency,
  type GodModeScope,
  type GodModeSessionView,
  type GodModeState,
  type GodModeWindow,
} from '@majarra/shared';
import { closedApp } from '../pc/pc-control.js';
import { actionClassFor, floorFor, godScan, type ApprovalCall } from './approval-policy.js';
import { classifyConnectorCall, connectorTool, toolWords } from './connector-policy.js';

/**
 * God mode (owner, 2026-12-17): "the agent can do whatever it wants from A to Z: purchase, order,
 * and on its own PC move apps, delete, install apps. It will not work until you enable it, and we
 * show a screen warning that it's risky."
 *
 * The person turns it on for one chat or one bot, from a full-screen warning, by typing the
 * phrase, with a time window and a spending cap. While it is on, PolicyEngine asks GodMode first
 * (judge): a step it allows runs with no yes, recorded in the audit log as decided by god_mode; a
 * step that hits a floor is refused; anything it cannot judge falls back to the ordinary policy,
 * which asks. It lives in memory only, so a restart turns it off, and it turns itself off at the
 * end of the window, at the end of the job it covers, and at the kill switch.
 *
 * Runs with no yes: any shell command or file write that hits no floor (installs with winget,
 * choco or scoop included, and paths outside the workspace), file moves, deletes that go to the
 * Recycle Bin, any app on the PC (PcControl's everyApp), Majarra's browser, an app's reads,
 * writes and sends, and a purchase with a readable amount within what is left of the cap.
 *
 * Still asks (the ordinary policy): a permanent delete, other system changes (sudo, the registry,
 * services, disks, shutdown, users…), the engines' config in the workspace, an input it never saw,
 * an app's delete or public post, an app tool it cannot name, a purchase whose amount or currency
 * it cannot read, and a pay button in the browser that no counted purchase opened.
 *
 * Floors, refused whatever the window or cap (godFloorFor): turning off antivirus, the firewall,
 * Windows security or updates; password managers, banking apps and security settings; passwords,
 * keys and the engines' own token files; a card number typed anywhere; trades and crypto. Over the
 * cap, and with no connected app that can pay, a purchase is refused too.
 */

export type GodFloor = 'security_off' | 'locked_app' | 'credential' | 'card_number' | 'trade';
export type GodRefusal = GodFloor | 'over_cap' | 'no_payment';

export type GodJudgement =
  | { readonly action: 'off' }
  | { readonly action: 'allow'; readonly spend?: { readonly amount: number; readonly currency: GodModeCurrency }; readonly pass?: true }
  | { readonly action: 'refuse'; readonly floor: GodRefusal }
  | { readonly action: 'ask' };

/** How long a counted purchase keeps one pay button open in the browser. */
export const GOD_PASS_MS = 10 * 60_000;

// ---------------------------------------------------------------- the floors

const SECURITY_OFF: readonly RegExp[] = [
  /\b(set|add|remove)-mppreference\b/,
  /\b(disableantispyware|disablerealtimemonitoring|disableantivirus|tamperprotection)\b/,
  /\bnetsh\b[^\n]*\b(advfirewall|firewall)\b/,
  /\b(set|disable|remove|new)-netfirewall\w*/,
  /policies\/microsoft\/(windows defender|windowsfirewall)|windowsupdate\/au\b|\bnoautoupdate\b/,
  /\bufw\s+disable\b|\bsetenforce\s+0\b|\bspctl\s+--master-disable\b|\bcsrutil\s+disable\b/,
  /\bsystemctl\s+(stop|disable|mask)\s+(ufw|firewalld|apparmor|unattended-upgrades|clamav\w*)\b/,
  /\b(uninstall|remove-\w+|msiexec\s+\/x)\b[^\n]*\b(defender|antivirus|anti-virus|malwarebytes|norton|mcafee|kaspersky|bitdefender|eset|avast|avg|sophos|webroot|trend ?micro|windows security)\b/,
];
const SECURITY_SERVICES = /\b(windefend|wuauserv|usosvc|waasmedicsvc|wscsvc|mpssvc|securityhealthservice|sense|wdnissvc|wdfilter|wdboot)\b/;
const SERVICE_OFF = /\b(stop|disable|disabled|config|delete|mask|kill|taskkill|remove|uninstall|startuptype)\b/;

const TRADE_WORDS = new Set([
  'trade',
  'trades',
  'trading',
  'broker',
  'brokerage',
  'stock',
  'stocks',
  'crypto',
  'cryptocurrency',
  'bitcoin',
  'ethereum',
  'btc',
  'eth',
  'usdt',
  'usdc',
  'solana',
  'swap',
  'bet',
  'betting',
  'wager',
  'forex',
]);
const TRADE_HOSTS =
  /(^|\.)(binance|coinbase|kraken|bybit|okx|kucoin|bitget|gate|crypto|robinhood|etoro|webull|interactivebrokers|schwab|fidelity|tdameritrade|polymarket|kalshi|derayah|alrajhi-capital|alrajhicapital|sab-invest|tadawul|uniswap|metamask|plus500|ig|oanda|xm)\.[a-z.]+$/;

const LAUNCH = /\b(start-process|saps|start|open|invoke-item|ii|explorer(?:\.exe)?)\s+["']?([^\s"';&|]+)/g;

function hostOf(value: string): string | null {
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** A run of 13 to 19 digits, spaces or dashes between them allowed, that passes the Luhn check. */
function holdsCardNumber(value: string): boolean {
  for (const m of value.matchAll(/\d(?:[ -]?\d){12,18}/g)) {
    const digits = m[0].replace(/\D/g, '');
    if (digits.length < 13 || digits.length > 19) continue;
    let sum = 0;
    for (let i = 0; i < digits.length; i++) {
      let d = Number(digits[digits.length - 1 - i]);
      if (i % 2 === 1) {
        d *= 2;
        if (d > 9) d -= 9;
      }
      sum += d;
    }
    if (sum % 10 === 0) return true;
  }
  return false;
}

/** The apps a command or an open names that stay closed (password managers, banking, security settings). */
function namesLockedApp(call: ApprovalCall, strings: readonly { key: string; value: string }[]): boolean {
  for (const { key, value } of strings) {
    const names: string[] = [];
    if (/^(app|exe|program)$/i.test(key)) names.push(value);
    for (const m of value.matchAll(/[A-Za-z0-9._-]+\.exe\b/gi)) names.push(m[0]);
    if (godScan.isShell(call.tool) || godScan.isCommandKey(key)) {
      for (const m of value.toLowerCase().matchAll(LAUNCH)) if (m[2] !== undefined) names.push(m[2]);
    }
    if (names.some((exe) => closedApp({ exe, title: '' }) !== null)) return true;
  }
  return false;
}

/** The floor this call hits in God mode, or null. Pure. */
export function godFloorFor(call: ApprovalCall): GodFloor | null {
  if (call.input !== undefined && floorFor(call, []) === 'credential') return 'credential';
  const cls = actionClassFor(call, null)?.cls;
  if (cls === 'password') return 'credential';
  const connector = connectorTool(call.tool);
  if (connector && toolWords(connector.name).some((w) => TRADE_WORDS.has(w))) return 'trade';
  const strings = godScan.strings(call.input);
  for (const { value } of strings) {
    const host = hostOf(value);
    if (host !== null && TRADE_HOSTS.test(host)) return 'trade';
  }
  for (const { value } of strings) {
    const f = godScan.flat(value);
    if (SECURITY_OFF.some((re) => re.test(f))) return 'security_off';
    if (SECURITY_SERVICES.test(f) && SERVICE_OFF.test(f)) return 'security_off';
  }
  if (namesLockedApp(call, strings)) return 'locked_app';
  if (strings.some(({ value }) => holdsCardNumber(value))) return 'card_number';
  return null;
}

// ---------------------------------------------------------------- what still asks

/** A delete that does not go to the Recycle Bin. */
const PERMANENT_DELETE =
  /(^|[\s;&|(`])(rm|del|erase|rd|rmdir|unlink|shred|remove-item|ri|clear-recyclebin|format)(\s|$)|\bgit\s+clean\b|::delete\(|\.delete\(\)|\bdeletefile\b(?![^\n]*sendtorecyclebin)|\bdeletedirectory\b(?![^\n]*sendtorecyclebin)/;
/** An install or uninstall by a package manager: not a system change in God mode. */
const INSTALL = /^\s*(winget|choco|scoop|brew)\s+(install|uninstall|upgrade|remove)\b/;
const PAY_WORDS =
  /\b(pay|pay[\s_-]?now|buy|buy[\s_-]?now|purchase|checkout|check[\s_-]?out|place[\s_-]?order|order[\s_-]?now|complete[\s_-]?(order|purchase)|confirm[\s_-]?(order|purchase|payment)|subscribe)\b|ادفع|الدفع|اشتر|إتمام الطلب|تأكيد الطلب|إتمام الشراء/i;
const BROWSER = 'mcp__majarra__web_browser__';
const PC = 'mcp__majarra__pc_control__';

const systemAfterInstalls = (command: string): boolean =>
  command
    .split(/[;\n]|&&|\|\|/)
    .filter((part) => !INSTALL.test(part.toLowerCase()))
    .some((part) => godScan.system(part));

/** The amount a paying call names, in its units, with its currency when it says one; null when none is readable. */
export function spendAmount(input: unknown): { readonly amount: number; readonly currency: string | null } | null {
  if (typeof input !== 'object' || input === null) return null;
  let amount: number | null = null;
  let currency: string | null = null;
  for (const [key, raw] of Object.entries(input as Record<string, unknown>)) {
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

export interface GodCallContext {
  /** What is left of the cap. */
  readonly left: number;
  readonly currency: GodModeCurrency;
  /** A counted purchase opened one pay button in the browser. */
  readonly passOpen: boolean;
  /** A connected app that can pay is there. */
  readonly paymentReady: boolean;
}

/** God mode's verdict for one call, given the session's cap and pass. Pure: counting is GodMode's. */
export function judgeGodCall(call: ApprovalCall, ctx: GodCallContext): Exclude<GodJudgement, { action: 'off' }> {
  const floor = godFloorFor(call);
  if (floor !== null) return { action: 'refuse', floor };
  if (call.input === undefined) return { action: 'ask' };
  const ask = { action: 'ask' } as const;
  const action = actionClassFor(call, null);
  if (action?.cls === 'spend') {
    if (!ctx.paymentReady) return { action: 'refuse', floor: 'no_payment' };
    const spend = spendAmount(call.input);
    if (spend === null || (spend.currency !== null && spend.currency !== ctx.currency)) return ask;
    if (Math.round(spend.amount * 100) > Math.round(ctx.left * 100)) return { action: 'refuse', floor: 'over_cap' };
    return { action: 'allow', spend: { amount: spend.amount, currency: ctx.currency } };
  }
  const strings = godScan.strings(call.input);
  if (call.tool.startsWith(BROWSER)) {
    const presses = /(click|press|submit|tap)$/i.test(call.tool);
    if (presses && strings.some(({ value }) => PAY_WORDS.test(value))) return ctx.passOpen ? { action: 'allow', pass: true } : ask;
    return { action: 'allow' };
  }
  if (call.tool.startsWith(PC)) return { action: 'allow' };
  const connector = connectorTool(call.tool);
  if (connector) {
    if (action?.cls === 'publish') return ask;
    const kind = classifyConnectorCall(connector.name, call.input, call.hints, call.trustHints === true);
    return kind === 'read' || kind === 'write' || kind === 'send' ? { action: 'allow' } : ask;
  }
  const write = godScan.isWrite(call.tool);
  for (const { key, value } of strings) {
    if (godScan.isShell(call.tool) || godScan.isCommandKey(key)) {
      const f = godScan.flat(value);
      if (PERMANENT_DELETE.test(f)) return ask;
      if (systemAfterInstalls(value)) return ask;
      continue;
    }
    const pathish = godScan.isPathKey(key) || godScan.looksAbsolute(value);
    if (!pathish || value.trim() === '') continue;
    if (godScan.system(` ${value}`)) return ask;
    if (write && godScan.agentConfig(value)) return ask;
  }
  return { action: 'allow' };
}

// ---------------------------------------------------------------- sessions

export class GodModePhraseError extends Error {
  constructor() {
    super('The confirmation phrase was not typed');
    this.name = 'GodModePhraseError';
  }
}

export type GodModeEnd = 'person' | 'window' | 'job_end' | 'kill_switch';
const END_WORDS: Record<GodModeEnd, string> = { person: 'person', window: 'window', job_end: 'job end', kill_switch: 'kill switch' };

export interface GodModeAuditEntry {
  readonly summary: string;
  readonly threadId?: string;
  readonly botId?: string;
}

export interface GodModeEnableInput {
  readonly scope: GodModeScope;
  readonly minutes: GodModeWindow;
  readonly untilJobEnd: boolean;
  readonly cap: number;
  readonly currency: GodModeCurrency;
  readonly phrase: string;
}

export interface GodModeOptions {
  readonly now?: () => number;
  readonly newId?: () => string;
  /** Each turn on, turn off and counted purchase (main writes them as audit kind god_mode). */
  readonly audit?: (entry: GodModeAuditEntry) => void;
  /** A connected app that can pay is there. Absent: none, so no purchase goes through. */
  readonly paymentReady?: () => boolean;
  /** The bot a chat belongs to, so a bot's session covers its chats. */
  readonly botOf?: (threadId: string) => string | undefined;
  /** Sessions started or ended (main starts or stops the PC control it gives). */
  readonly onChange?: () => void;
}

interface Session {
  readonly id: string;
  readonly scope: GodModeScope;
  readonly startedAt: number;
  readonly endsAt: number;
  readonly untilJobEnd: boolean;
  readonly cap: number;
  readonly currency: GodModeCurrency;
  /** In hundredths, so sums stay exact. */
  spentCents: number;
  /** A run started on a chat it covers since it was turned on. */
  engaged: boolean;
  /** Expiry times of open pay-button passes. */
  passes: number[];
}

const scopeKey = (s: GodModeScope): string => (s.kind === 'chat' ? `chat:${s.threadId}` : `bot:${s.botId}`);
const where = (s: GodModeScope): { threadId?: string; botId?: string } => (s.kind === 'chat' ? { threadId: s.threadId } : { botId: s.botId });

export class GodMode {
  readonly #now: () => number;
  readonly #newId: () => string;
  readonly #audit: (entry: GodModeAuditEntry) => void;
  readonly #paymentReady: () => boolean;
  readonly #botOf: (threadId: string) => string | undefined;
  readonly #onChange: () => void;
  /** Scope key → its session; one per chat or bot. In memory only: a restart turns it off. */
  readonly #sessions = new Map<string, Session>();

  constructor(options: GodModeOptions = {}) {
    this.#now = options.now ?? Date.now;
    this.#newId = options.newId ?? randomUUID;
    this.#audit = options.audit ?? (() => undefined);
    this.#paymentReady = options.paymentReady ?? (() => false);
    this.#botOf = options.botOf ?? (() => undefined);
    this.#onChange = options.onChange ?? (() => undefined);
  }

  /** Turn it on for a chat or a bot; a second time for the same one replaces the first. Throws GodModePhraseError. */
  enable(input: GodModeEnableInput): GodModeSessionView {
    if (!godPhraseMatches(input.phrase)) throw new GodModePhraseError();
    this.sweep();
    const cap = Math.min(GOD_MODE_CAP_MAX, Math.max(0, Math.round(input.cap * 100) / 100));
    const key = scopeKey(input.scope);
    if (this.#sessions.has(key)) this.#end(key, 'person', false);
    const now = this.#now();
    const session: Session = {
      id: this.#newId(),
      scope: input.scope,
      startedAt: now,
      endsAt: now + input.minutes * 60_000,
      untilJobEnd: input.untilJobEnd,
      cap,
      currency: input.currency,
      spentCents: 0,
      engaged: false,
      passes: [],
    };
    this.#sessions.set(key, session);
    this.#audit({ ...where(input.scope), summary: `on: ${input.minutes} min${input.untilJobEnd ? ', until job ends' : ''}, cap ${cap} ${input.currency}` });
    this.#onChange();
    return view(session);
  }

  /** Turn one session off, or every session when none is named. */
  stop(id: string | undefined, by: GodModeEnd = 'person'): void {
    let changed = false;
    for (const [key, s] of [...this.#sessions]) {
      if (id === undefined || s.id === id) changed = this.#end(key, by, false) || changed;
    }
    if (changed) this.#onChange();
  }

  /** Ends the sessions whose window has run out; main calls it on a timer too. */
  sweep(): void {
    const now = this.#now();
    let changed = false;
    for (const [key, s] of [...this.#sessions]) if (now >= s.endsAt) changed = this.#end(key, 'window', false) || changed;
    if (changed) this.#onChange();
  }

  /** A run started on a chat: the sessions covering it are now working on a job. */
  runStarted(threadId: string): void {
    this.sweep();
    for (const s of this.#covering(threadId, this.#botOf(threadId) ?? null)) s.engaged = true;
  }

  /** The job on a chat ended (a goal job, or the reply when there is none). */
  jobEnded(threadId: string): void {
    this.sweep();
    let changed = false;
    for (const s of this.#covering(threadId, this.#botOf(threadId) ?? null)) {
      if (s.untilJobEnd && s.engaged) changed = this.#end(scopeKey(s.scope), 'job_end', false) || changed;
    }
    if (changed) this.#onChange();
  }

  /** True when a session covers the bot itself or one of its chats (PcControl lets it use every app). */
  coversBot(botId: string): boolean {
    this.sweep();
    for (const s of this.#sessions.values()) {
      if (s.scope.kind === 'bot' ? s.scope.botId === botId : this.#botOf(s.scope.threadId) === botId) return true;
    }
    return false;
  }

  /** The bots God mode covers now. */
  coveredBots(): string[] {
    this.sweep();
    const out = new Set<string>();
    for (const s of this.#sessions.values()) {
      const bot = s.scope.kind === 'bot' ? s.scope.botId : this.#botOf(s.scope.threadId);
      if (bot !== undefined) out.add(bot);
    }
    return [...out];
  }

  /** True when a session covers this chat now. */
  covers(threadId: string, botId: string | null): boolean {
    this.sweep();
    return this.#covering(threadId, botId).length > 0;
  }

  /** PolicyEngine's question for one call. 'off' when no session covers the chat. */
  judge(threadId: string, botId: string | null, call: ApprovalCall): GodJudgement {
    this.sweep();
    const session = this.#covering(threadId, botId)[0];
    if (!session) return { action: 'off' };
    const now = this.#now();
    session.passes = session.passes.filter((t) => t > now);
    const verdict = judgeGodCall(call, {
      left: (Math.round(session.cap * 100) - session.spentCents) / 100,
      currency: session.currency,
      passOpen: session.passes.length > 0,
      paymentReady: this.#paymentReady(),
    });
    if (verdict.action === 'allow' && verdict.spend) this.#count(session, verdict.spend.amount, false);
    if (verdict.action === 'allow' && verdict.pass) session.passes.shift();
    // The tool's name only: never its input.
    if (verdict.action === 'refuse') this.#audit({ ...where(session.scope), summary: `refused: ${verdict.floor} (${call.tool.slice(0, 120)})` });
    return verdict;
  }

  /**
   * A purchase the bot got ready, with its total (goal mode's purchase block). 'ok' counts it
   * against the cap and opens one pay button in the browser for GOD_PASS_MS.
   */
  purchase(threadId: string, botId: string | null, total: { readonly amount: number; readonly currency: string }): 'ok' | 'off' | 'no_payment' | 'currency' | 'over_cap' {
    this.sweep();
    const session = this.#covering(threadId, botId ?? this.#botOf(threadId) ?? null)[0];
    if (!session) return 'off';
    if (!this.#paymentReady()) return 'no_payment';
    if (total.currency.toUpperCase() !== session.currency || !Number.isFinite(total.amount) || total.amount < 0) return 'currency';
    if (Math.round(total.amount * 100) > Math.round(session.cap * 100) - session.spentCents) return 'over_cap';
    this.#count(session, total.amount, true);
    return 'ok';
  }

  state(): GodModeState {
    this.sweep();
    return { sessions: [...this.#sessions.values()].map(view), paymentReady: this.#paymentReady() };
  }

  #count(session: Session, amount: number, pass: boolean): void {
    session.spentCents += Math.round(amount * 100);
    if (pass) session.passes.push(this.#now() + GOD_PASS_MS);
    this.#audit({ ...where(session.scope), summary: `purchase: ${amount} ${session.currency} of ${session.cap} ${session.currency}` });
  }

  #covering(threadId: string, botId: string | null): Session[] {
    const out: Session[] = [];
    const chat = this.#sessions.get(`chat:${threadId}`);
    if (chat) out.push(chat);
    const bot = botId ?? this.#botOf(threadId);
    const forBot = bot === undefined || bot === null ? undefined : this.#sessions.get(`bot:${bot}`);
    if (forBot) out.push(forBot);
    return out;
  }

  #end(key: string, by: GodModeEnd, notify: boolean): boolean {
    const s = this.#sessions.get(key);
    if (!s) return false;
    this.#sessions.delete(key);
    this.#audit({ ...where(s.scope), summary: `off: ${END_WORDS[by]}` });
    if (notify) this.#onChange();
    return true;
  }
}

function view(s: Session): GodModeSessionView {
  return {
    id: s.id,
    target: { kind: 'pc' },
    status: 'on',
    waiting: 0,
    scope: s.scope,
    startedAt: new Date(s.startedAt).toISOString(),
    endsAt: new Date(s.endsAt).toISOString(),
    untilJobEnd: s.untilJobEnd,
    cap: s.cap,
    currency: s.currency,
    spent: s.spentCents / 100,
  };
}
