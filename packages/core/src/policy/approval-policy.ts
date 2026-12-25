import path from 'node:path';
import {
  APPROVAL_LEVELS,
  CHAT_MODES,
  DEFAULT_YES_RULES,
  LOCKED_ACTION_CLASSES,
  type ActionClass,
  type ApprovalLevel,
  type PolicyLevel,
  type YesRules,
} from '@majarra/shared';
import type { McpToolHints } from '../mcp/client/mcp-client.js';
import { classifyConnectorCall, connectorTool, toolWords, type ConnectorKind } from './connector-policy.js';
import { ownDataTool, writtenCells } from './own-tools.js';

/**
 * Approval levels (P2-B8): what a bot's stored `approvalLevel` does to a tool call the engine
 * routed to us for permission. Pure, so every level × risk class × floor is unit-tested.
 *
 * | level      | low   | medium              | high | never-auto floor |
 * |------------|-------|---------------------|------|------------------|
 * | ask_always | ask   | ask                 | ask  | ask              |
 * | ask_risky  | ask   | ask                 | ask  | ask              |
 * | just_do_it | allow | allow (ask if the thread read untrusted content) | ask | ask |
 *
 * ask_risky is the Phase 1 behaviour, unchanged: every call that reaches us asks. Its "reads go
 * ahead" comes from the engine itself (Claude Code runs reads inside its working folder without
 * routing them). ask_always also makes the engine route those reads (EngineRunRequest.askEveryTool).
 *
 * What just_do_it still asks for, always:
 * - high risk: shell commands (Bash, PowerShell, any shell-named tool), and file writes that are
 *   not provably inside the workspace;
 * - the floor (FloorReason): credential, token and key paths (.ssh, .aws, .env, *.pem, browser
 *   login data, the engines' own config folders…); any path outside the workspace, read or
 *   write; commands that touch the OS (sudo, registry, services, shutdown, disk tools, execution
 *   policy, piping a download into a shell…); writes to agent config inside the workspace
 *   (.claude, .codex, .mcp.json, CLAUDE.md, AGENTS.md, .git); a call whose input we never saw;
 * - after untrusted content (web fetch, web search, any MCP/connector tool) was read anywhere in
 *   the thread: every medium call too (P4-B2's "risky call after web read is forced to ask").
 * A file edit whose every path resolves inside the workspace, with no floor hit, is medium, so
 * just_do_it lets it run until the thread is tainted.
 *
 * Connector tools (`mcp__<server>__<tool>`, P6-B4, connector-policy.ts) are judged by what they
 * do: a read is low, so just_do_it runs it even on a tainted thread (it goes to the person's own
 * account); a write, a send, a delete and any tool we cannot show to be a read are high, so they
 * ask at every level. The floors still apply to their input (a filesystem server's paths are local).
 *
 * full_access, a chat's Full access mode (owner, 2026-12-11), also runs high-risk calls (shell
 * commands, connector writes, a browser click) without asking. It still asks for the floor above
 * (passwords and keys, any path outside the workspace, system changes, agent config, an input we
 * never saw), for a connector send or delete, which cannot be undone, and, once the thread read
 * untrusted content, for every high-risk call, so a page cannot steer a command or a payment.
 *
 * Our own data tools (own-tools.ts: a board looked at or drawn on) run at every level but
 * ask_always, also on a tainted thread: they reach nobody and can be undone.
 *
 * Which actions need a yes (P12-L1, YesRules): after the table above, the person's rule for the
 * call's kind of action (actionClassFor) is applied. 'ask' makes it ask at every level, Full access
 * included. 'bot_level' keeps the table. 'no_ask' lets a connector send, post, delete or write run
 * without asking, but only under just_do_it or full_access, with no floor hit, on a thread that has
 * not read untrusted content, and only for a tool we can name the kind of. Spending money and
 * passwords always ask, whatever is stored.
 *
 * The level comes from the bot row, or the chat's own mode, at run start; neither the engine nor the model can change it.
 * The engine's own risk label is only ever raised by our classification, never lowered, except
 * for the in-workspace file edit above and a connector read, which we judge ourselves.
 */

export type PolicyRisk = 'low' | 'medium' | 'high';

/** Why a call can never run without asking, whatever the level. */
export type FloorReason = 'credential' | 'outside_workspace' | 'system' | 'agent_config' | 'unknown_input';

export interface ApprovalContext {
  readonly level: PolicyLevel;
  /** The thread has read untrusted content (this run or an earlier one). */
  readonly tainted: boolean;
  /** Folders the bot may work in (main: the app's workspace). Empty: every path counts as outside. */
  readonly workspaceDirs: readonly string[];
  /** The person's rules for which actions need a yes (P12-L1). Absent: the defaults. */
  readonly yesRules?: YesRules;
}

export interface ApprovalCall {
  /** The tool the engine asks to run. */
  readonly tool: string;
  /** The engine's own risk label (Claude: classifyClaudeTool). */
  readonly engineRisk: PolicyRisk;
  /** The tool input from the engine's tool_call; undefined when none was seen for this call. */
  readonly input: unknown;
  /** A connector tool's hints from its server (P6-B4). Untrusted: they can only make it ask more. */
  readonly hints?: McpToolHints;
  /** The server is a tested connector (P11-B3): its readOnlyHint may mark an unnamed tool a read. */
  readonly trustHints?: boolean;
}

export interface ApprovalVerdict {
  readonly action: 'ask' | 'allow';
  /** The risk the policy used (stored on the tool_run row). */
  readonly risk: PolicyRisk;
  readonly floor: FloorReason | null;
}

/** A stored level we do not know (a newer database, a bad row) runs as ask_risky, never looser. */
export function resolveApprovalLevel(value: unknown): ApprovalLevel {
  return (APPROVAL_LEVELS as readonly unknown[]).includes(value) ? (value as ApprovalLevel) : 'ask_risky';
}

/** A stored chat mode, or ask_always for anything else (fail closed: a bad value never allows more). */
export function resolveChatMode(value: unknown): PolicyLevel {
  return (CHAT_MODES as readonly unknown[]).includes(value) ? (value as PolicyLevel) : 'ask_always';
}

const RANK: Record<PolicyRisk, number> = { low: 0, medium: 1, high: 2 };
const maxRisk = (a: PolicyRisk, b: PolicyRisk): PolicyRisk => (RANK[a] >= RANK[b] ? a : b);

const norm = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, '');

const READ_TOOLS = new Set(['read', 'glob', 'grep', 'notebookread', 'ls', 'listfiles', 'readfile', 'listdir']);
const WRITE_TOOLS = new Set([
  'write',
  'edit',
  'multiedit',
  'notebookedit',
  'writefile',
  'editfile',
  'createfile',
  'deletefile',
  'movefile',
]);
const SHELL_TOOLS = new Set([
  'bash',
  'powershell',
  'shell',
  'cmd',
  'terminal',
  'exec',
  'runcommand',
  'runshell',
  'executecommand',
  'bashoutput',
  'killshell',
]);

const isShellTool = (tool: string): boolean => SHELL_TOOLS.has(norm(tool));
const isWriteTool = (tool: string): boolean => WRITE_TOOLS.has(norm(tool));

/** Our own risk for a tool name; unknown and MCP tools are medium, never low. */
export function classifyTool(tool: string): PolicyRisk {
  const n = norm(tool);
  if (SHELL_TOOLS.has(n) || WRITE_TOOLS.has(n)) return 'high';
  if (READ_TOOLS.has(n)) return 'low';
  return 'medium';
}

const UNTRUSTED_EXACT = new Set(['webfetch', 'websearch']);
const UNTRUSTED_WORD = /(^|[_\-.])(web|fetch|browse|browser|http|https|url|download|scrape|email|mail|inbox)([_\-.]|$)/i;

/**
 * Tools whose output is untrusted content (PLAN §3 prompt injection, P4-B2): web fetch and
 * search, and every MCP / connector tool (P6-B4). Seen once in a thread, the thread is tainted.
 */
export function isUntrustedSource(tool: string): boolean {
  if (tool.startsWith('mcp__')) return true;
  if (UNTRUSTED_EXACT.has(norm(tool))) return true;
  return UNTRUSTED_WORD.test(tool);
}

// ---------------------------------------------------------------- input scanning

const MAX_DEPTH = 6;
const MAX_STRINGS = 500;
/** Text a file tool writes into a file: data, not a path or a command. */
const WRITTEN_TEXT_KEYS = new Set(['content', 'newstring', 'oldstring', 'newsource', 'edits', 'text']);
const PATH_KEY = /path|file|dir|folder|cwd|target|dest|source|src|location|root/i;
const COMMAND_KEY = /^(command|cmd|script|code|args|argv|shell|exec|powershell|program|executable|commandline)$/i;

export interface Scanned {
  readonly key: string;
  readonly value: string;
}

function collectStrings(input: unknown, written: ReadonlySet<string> | null): Scanned[] {
  const out: Scanned[] = [];
  const walk = (value: unknown, key: string, depth: number): void => {
    if (out.length >= MAX_STRINGS || depth > MAX_DEPTH) return;
    if (typeof value === 'string') {
      out.push({ key, value });
    } else if (Array.isArray(value)) {
      for (const v of value) walk(v, key, depth + 1);
    } else if (typeof value === 'object' && value !== null) {
      for (const [k, v] of Object.entries(value)) {
        if (written?.has(norm(k)) === true) continue;
        walk(v, k, depth + 1);
      }
    }
  };
  walk(input, '', 0);
  return out;
}

/** Forward slashes, lower case: one shape for the patterns below. */
const flat = (s: string): string => s.replace(/\\/g, '/').toLowerCase();

const CREDENTIAL_PATTERNS: readonly RegExp[] = [
  /(^|[/\s"'=:])\.(ssh|gnupg|aws|azure|kube|docker|netrc|pgpass|npmrc|pypirc|git-credentials|claude|claude\.json|codex|grok|gemini|vault-token|my\.cnf|mylogin\.cnf|terraform\.d|terraformrc|s3cfg|boto|password-store|databrickscfg|snowflake|huggingface)([/\s"']|$)/,
  /(^|[/\s"'=:])\.cursor\/(auth|cli-config|credentials)\w*\.json\b/,
  /(^|[/\s"'=:])_netrc([\s"']|$)/,
  /(^|[/\s"'=:])\.config\/(gcloud|gh|hub|github-copilot|op|rclone|cursor|doctl|hcloud|configstore|containers\/auth\.json)([/\s"']|$)/,
  /\/(opencode|crush)\/(auth|mcp-auth)\.json\b/,
  /\/keyrings([/\s"']|$)|\brclone\.conf\b/,
  /\/github cli\/hosts\.ya?ml\b|\/etc\/mysql\/debian\.cnf\b/,
  /(^|\/)(\.config|appdata\/(roaming|local)|application support)\/(bitwarden( cli)?|1password|keepassxc|lastpass|dashlane|nordpass|proton pass|exodus|electrum|atomic|ledger live)([/"']|$)/,
  /(^|[/\s"'=:])\.(electrum|bitcoin|litecoin|dogecoin|ethereum|bitmonero|exodus)([/\s"']|$)/,
  /\/etc\/(kubernetes\/([\w-]+\.conf|pki)|wireguard|openvpn|ssl\/private|letsencrypt\/(live|archive|accounts)|krb5\.keytab)([/\s"']|$)/,
  /\/proc\/[^/\s"']+\/(environ|mem)\b/,
  /(^|[/\s"'=:])\.env(\.[a-z0-9_-]+)?([\s"']|$)/,
  /\bid_(rsa|dsa|ecdsa|ed25519)\b/,
  /\bauthorized_keys\b/,
  /\bcredentials?([./\s"']|$)/,
  /\b(secrets?|tokens?|passwords?|apikeys?|api_keys?)\.(json|ya?ml|toml|txt|ini|env)\b/,
  /\.(pem|key|p12|pfx|keystore|jks|kdbx|ppk|asc|gpg)([\s"']|$)/,
  /\bkeychains?\b/,
  /\blogin data\b|\bcookies(\.sqlite)?\b|\bkey[34]\.db\b|\blogins\.json\b|\bwallet\b/,
  /microsoft\/(credentials|protect|vault)/,
  /\/etc\/(shadow|sudoers|passwd|gshadow)\b/,
  /system32\/config\/(sam|security|system)\b/,
  /\b(cmdkey|vaultcmd|security\s+find-(generic|internet)-password|secret-tool)\b/,
];

const SYSTEM_PATTERNS: readonly RegExp[] = [
  /(^|[\s;&|(`])(sudo|su|doas|runas|pkexec)\b/,
  /\b(reg(\.exe)?\s+(add|delete|import|load|restore|copy)|regedit|regini)\b/,
  /\bhk(lm|cu|cr|u|cc)[:/]|\bhkey_/,
  /\b(bcdedit|diskpart|mkfs(\.\w+)?|fdisk|parted|vssadmin|wbadmin|cipher\s+\/w|takeown|icacls|cacls|attrib)\b/,
  /\bformat(\.com)?\s+[a-z]:/,
  /\bdd\s+[^|;]*\bof=/,
  /\b(shutdown|reboot|halt|poweroff|init\s+[06]|stop-computer|restart-computer)\b/,
  /\b(systemctl|launchctl|service\s+\S+\s+(start|stop|restart)|sc(\.exe)?\s+(create|config|delete|stop|start)|schtasks|crontab|at\s+\d)/,
  /\b(netsh|iptables|ufw|pfctl|route\s+(add|delete)|set-netfirewall\w*|new-netfirewallrule)\b/,
  /\b(set-executionpolicy|set-mppreference|add-mppreference|set-itemproperty|new-itemproperty|setx|bcdboot)\b/,
  /\b(useradd|usermod|userdel|passwd|chpasswd|net\s+(user|localgroup)|add-localgroupmember)\b/,
  /\b(chmod|chown|chattr|chflags)\b[^|;]*\s\/(\s|$)|\b(chmod|chown)\s+-r\b/,
  /\b(defaults\s+write|csrutil|nvram|spctl|tccutil|kextload)\b/,
  /(^|[\s"'=>])\/(etc|usr|bin|sbin|boot|system|library|private|var\/root)\//,
  /\bc:\/windows\b|%(systemroot|windir|programfiles|programdata)%|\$env:(systemroot|windir|programfiles)/,
  /\bprogram files\b/,
  /\b(curl|wget|iwr|invoke-webrequest|irm|invoke-restmethod)\b[^\n]*\|\s*(sh|bash|zsh|iex|invoke-expression|python\d?|node|pwsh|powershell)\b/,
  /\b(iex|invoke-expression)\b/,
  /\b(powershell|pwsh)(\.exe)?\b[^\n]*\s-(e|ec|enc|encodedcommand)\s/,
  /\bbase64\s+(-d|--decode)\b[^\n]*\|/,
  /(^|[\s;&|])rm\s+(-[a-z]*\s+)*(\/|~|\*|\$home)(\s|$)/,
  /(^|[\s;&|])(del|erase|rd|rmdir)\s+[^\n]*\/s\b/,
  /\b(remove-item|ri)\b[^\n]*-recurse\b[^\n]*(?:[a-z]:\/|~|\$home|\$env:)/,
];

const looksAbsolute = (s: string): boolean =>
  /^(\/|~|[a-zA-Z]:[\\/]|\\\\|%[a-z_]+%|\$home\b|\$env:|\$\{?home\}?|file:\/\/)/i.test(s);
const isUrl = (s: string): boolean => /^[a-z][a-z0-9+.-]*:\/\//i.test(s) && !/^file:\/\//i.test(s);
const isWindowsLike = (s: string): boolean => /^[a-zA-Z]:[\\/]/.test(s) || s.startsWith('\\\\');

function stripFileUrl(s: string): string {
  if (!/^file:\/\//i.test(s)) return s;
  const rest = s.slice('file://'.length);
  return /^\/[a-zA-Z]:/.test(rest) ? rest.slice(1) : rest;
}

/**
 * True only when `candidate` resolves inside one of `dirs`. Home (~), environment variables and
 * anything we cannot resolve count as outside. Symlinks are not followed: this is a string check,
 * so a link inside the workspace that points out is still caught only by the engine's own rules.
 */
export function isInsideWorkspace(candidate: string, dirs: readonly string[]): boolean {
  const raw = stripFileUrl(candidate.trim());
  if (raw === '' || /^(~|%|\$)/.test(raw)) return false;
  for (const dir of dirs) {
    const win = isWindowsLike(dir) || isWindowsLike(raw);
    const p = win ? path.win32 : path.posix;
    if (win !== isWindowsLike(dir)) continue;
    if (p.isAbsolute(raw) !== true && /^[a-zA-Z]:(?![\\/])/.test(raw)) continue; // C:foo: drive-relative
    const root = p.resolve(dir);
    const full = p.resolve(root, raw);
    const rel = win ? p.relative(root.toLowerCase(), full.toLowerCase()) : p.relative(root, full);
    if (rel === '' || (!rel.startsWith('..') && !p.isAbsolute(rel))) return true;
  }
  return false;
}

/** Tokens of a command line that look like paths: absolute, home, env-var or with a `..` step. */
function commandPaths(command: string): string[] {
  const tokens = command.match(/"[^"]*"|'[^']*'|[^\s;&|<>()]+/g) ?? [];
  const out: string[] = [];
  for (let t of tokens) {
    t = t.replace(/^["']|["']$/g, '');
    if (isUrl(t)) continue;
    // `--out=/x`, `of=/x`, `>/x`: the path is after the last = or >.
    const eq = t.search(/[=>][^=>]*$/);
    if (eq !== -1 && eq < t.length - 1) t = t.slice(eq + 1);
    if (t === '' || /^(\/dev\/null|nul)$/i.test(t)) continue;
    if (looksAbsolute(t) || /(^|[\\/])\.\.([\\/]|$)/.test(t)) out.push(t);
  }
  return out;
}

const AGENT_CONFIG = /(^|\/)(\.(claude|codex|git|vscode|cursor|mcp\.json)|claude\.md|agents\.md|\.mcp\.json)(\/|$)/;

/**
 * God mode (2026-12-17, god-mode.ts) reads a call with the same scan as the floors above: every
 * string of the input with its key, whether the tool is a shell or a file writer, and whether a
 * string touches the OS the way SYSTEM_PATTERNS means.
 */
export const godScan = Object.freeze({
  strings: (input: unknown, without: ReadonlySet<string> | null = null): readonly Scanned[] => collectStrings(input, without),
  isShell: (tool: string): boolean => isShellTool(tool),
  isWrite: (tool: string): boolean => isWriteTool(tool),
  isCommandKey: (key: string): boolean => COMMAND_KEY.test(key),
  isPathKey: (key: string): boolean => PATH_KEY.test(key) && !COMMAND_KEY.test(key),
  looksAbsolute: (value: string): boolean => looksAbsolute(value),
  system: (value: string): boolean => SYSTEM_PATTERNS.some((re) => re.test(flat(value))),
  agentConfig: (value: string): boolean => AGENT_CONFIG.test(flat(value)),
  flat: (value: string): string => flat(value),
});

/** The first floor this call hits, or null. */
export function floorFor(call: ApprovalCall, workspaceDirs: readonly string[]): FloorReason | null {
  if (call.input === undefined) return 'unknown_input';
  if (ownDataTool(call.tool)) return null;
  const shell = isShellTool(call.tool);
  const write = isWriteTool(call.tool);
  const strings = collectStrings(call.input, write ? WRITTEN_TEXT_KEYS : writtenCells(call.tool));
  for (const { value } of strings) {
    const f = flat(value);
    if (CREDENTIAL_PATTERNS.some((re) => re.test(f))) return 'credential';
  }
  for (const { key, value } of strings) {
    if (!(shell || COMMAND_KEY.test(key))) continue;
    const f = flat(value);
    if (SYSTEM_PATTERNS.some((re) => re.test(f))) return 'system';
    if (commandPaths(value).some((t) => !isInsideWorkspace(t, workspaceDirs))) return 'outside_workspace';
  }
  for (const { key, value } of strings) {
    if (isUrl(value)) continue;
    const pathish = (PATH_KEY.test(key) && !COMMAND_KEY.test(key)) || looksAbsolute(value);
    if (!pathish || value.trim() === '') continue;
    if (!isInsideWorkspace(value, workspaceDirs)) return 'outside_workspace';
    if (write && AGENT_CONFIG.test(flat(value))) return 'agent_config';
  }
  return null;
}

/** True when a file tool names at least one path and every one of them is inside the workspace. */
function writeStaysInside(call: ApprovalCall, workspaceDirs: readonly string[]): boolean {
  const paths = collectStrings(call.input, WRITTEN_TEXT_KEYS).filter((s) => PATH_KEY.test(s.key) && s.value.trim() !== '');
  return paths.length > 0 && paths.every((s) => isInsideWorkspace(s.value, workspaceDirs));
}

/** The policy's risk for a call: the engine's label raised by ours (see the file comment). */
export function riskFor(call: ApprovalCall, workspaceDirs: readonly string[]): PolicyRisk {
  if (ownDataTool(call.tool)) return 'low';
  const connector = connectorTool(call.tool);
  if (connector) return classifyConnectorCall(connector.name, call.input, call.hints, call.trustHints === true) === 'read' ? 'low' : 'high';
  if (isWriteTool(call.tool) && call.input !== undefined && writeStaysInside(call, workspaceDirs)) return 'medium';
  return maxRisk(call.engineRisk, classifyTool(call.tool));
}

const PASSWORD_WORDS = new Set([
  'password',
  'passwords',
  'passcode',
  'passwd',
  'credential',
  'credentials',
  'secret',
  'secrets',
  'otp',
  'totp',
  'mfa',
  '2fa',
  'vault',
  'keychain',
]);
const SPEND_WORDS = new Set([
  'pay',
  'payment',
  'payments',
  'payout',
  'buy',
  'purchase',
  'order',
  'checkout',
  'charge',
  'transfer',
  'subscribe',
  'refund',
  'donate',
  'tip',
  'spend',
  'wire',
  'withdraw',
]);
const NO_COST = /^(meetings?|calls?|calendar|slots?|appointments?|interviews?|demos?|desks?|webhooks?|events?|topics?|channels?|notifications?|newsletters?|pubsub|feeds?|threads?|push|mailing|lists?|emails?|issues?|repos?|repository)$/;
/**
 * Tools that pay and do not say so in one word: `send_money`, `book_flight`, `accept_quote`,
 * `resume_campaign`. Booking a meeting and subscribing to a webhook pay nothing.
 */
function paysByName(words: readonly string[]): boolean {
  const has = (...any: readonly string[]): boolean => any.some((word) => words.includes(word));
  if (has('send', 'remit', 'move') && has('money', 'funds', 'cash', 'remittance', 'crypto', 'coins', 'transaction', 'tokens')) return true;
  if (has('remit', 'remittance', 'stake', 'swap', 'invest', 'reorder', 'preorder', 'hire', 'topup', 'recharge', 'pledge')) return true;
  if (has('top', 'topped') && has('up')) return true;
  if (has('credits') && has('add', 'buy', 'purchase', 'load')) return true;
  if (has('trial')) return true;
  if (has('gift') && has('card', 'cards', 'voucher')) return true;
  if (has('bid', 'bet') && !has('get', 'list')) return true;
  if (has('accept', 'approve', 'sign', 'confirm') && has('quote', 'quotes', 'offer', 'estimate', 'bid', 'order', 'cart', 'trip', 'ride', 'fare')) return true;
  if (has('complete', 'finish', 'finalize', 'submit', 'confirm') && has('cart', 'basket', 'sale', 'trade')) return true;
  if (has('upgrade', 'renew', 'extend') && has('plan', 'subscription', 'domain', 'membership', 'account', 'licence', 'license', 'lease', 'tier')) return true;
  if (has('launch', 'resume', 'activate', 'enable', 'unpause', 'start', 'boost', 'promote') && has('campaign', 'campaigns', 'ad', 'ads', 'adset', 'post')) return true;
  if (has('budget', 'budgets') && has('campaign', 'campaigns', 'ad', 'ads', 'adset')) return true;
  if (words.some((word) => NO_COST.test(word))) return false;
  if (has('subscription', 'subscriptions', 'membership', 'autopay')) return true;
  if (has('book', 'reserve') && !has('create', 'add', 'update', 'edit', 'write')) return true;
  return has('booking', 'bookings', 'reservation', 'reservations') || (has('request', 'order', 'hail') && has('ride', 'taxi', 'cab'));
}
const PUBLISH_WORDS = new Set(['publish', 'tweet', 'retweet', 'broadcast', 'announce']);

const OPEN_WORDS = /^(permissions?|visibility|sharing|acl|acls|collaborators?|publicize)$/;
const OPEN_KEY = /^(visibility|is_?public|public|access|acl|sharing|share_?with|link_?access|general_?access)$/i;
/** True when a change decides who can see or open something. */
function opensToOthers(words: readonly string[], input: unknown): boolean {
  if (words.some((w) => OPEN_WORDS.test(w))) return true;
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return false;
  return Object.entries(input).some(([key, value]) =>
    OPEN_KEY.test(key) ? value === true || (typeof value === 'string' && /public|anyone|everyone|open|link|world|unlisted|internal/i.test(value)) : /^private$/i.test(key) ? value === false : false,
  );
}

/** The kind of action a call is, for the person's yes rules (P12-L1), or null when no rule applies. */
export function actionClassFor(call: ApprovalCall, floor: FloorReason | null): { readonly cls: ActionClass; readonly kind: ConnectorKind | null } | null {
  const connector = connectorTool(call.tool);
  if (floor === 'credential') return { cls: 'password', kind: null };
  if (!connector) return null;
  const words = toolWords(connector.name);
  const kind = classifyConnectorCall(connector.name, call.input, call.hints, call.trustHints === true);
  if (words.some((w) => PASSWORD_WORDS.has(w))) return { cls: 'password', kind };
  if (kind === 'read') return null;
  if (words.some((w) => SPEND_WORDS.has(w)) || (kind !== 'destructive' && paysByName(words))) return { cls: 'spend', kind };
  if (opensToOthers(words, call.input) && kind !== 'destructive') return { cls: 'publish', kind };
  if (words.some((w) => PUBLISH_WORDS.has(w)) && (kind === 'send' || kind === 'write')) return { cls: 'publish', kind };
  if (kind === 'send') return { cls: 'send', kind };
  if (kind === 'destructive') return { cls: 'delete', kind };
  return { cls: 'write', kind };
}

/**
 * P12-C3: Majarra's own tools that always wait for the person's yes, at every level, under every
 * yes rule, and with nothing offered or remembered (PolicyEngine). Passing the browser moves
 * signed-in sites to another bot's chat, so only the person can say yes to it.
 */
const PERSON_ONLY_TOOLS: ReadonlySet<string> = new Set(['mcp__majarra__team__pass_browser']);

/** True for a tool that only the person's yes can run. */
export function personOnlyTool(tool: string): boolean {
  return PERSON_ONLY_TOOLS.has(tool);
}

const isLocked = (cls: ActionClass): boolean => (LOCKED_ACTION_CLASSES as readonly ActionClass[]).includes(cls);

/** Ask or allow, per the table at the top of this file and the person's yes rules. Anything unexpected asks. */
export function decideApproval(context: ApprovalContext, call: ApprovalCall): ApprovalVerdict {
  const floor = floorFor(call, context.workspaceDirs);
  const base = levelVerdict(context, call, floor);
  if (personOnlyTool(call.tool)) return { action: 'ask', risk: base.risk, floor };
  const action = actionClassFor(call, floor);
  if (!action) return base;
  const rules = context.yesRules ?? DEFAULT_YES_RULES;
  const rule = isLocked(action.cls) ? 'ask' : rules[action.cls];
  if (rule === 'ask') return { action: 'ask', risk: base.risk, floor };
  if (rule === 'bot_level') return base;
  const levelAllows = context.level === 'just_do_it' || context.level === 'full_access';
  if (levelAllows && floor === null && !context.tainted && action.kind !== 'unknown' && action.kind !== null) {
    return { action: 'allow', risk: base.risk, floor };
  }
  return base;
}

/** The table at the top of this file, before the person's yes rules. */
function levelVerdict(context: ApprovalContext, call: ApprovalCall, floor: FloorReason | null): ApprovalVerdict {
  const risk = riskFor(call, context.workspaceDirs);
  const ask: ApprovalVerdict = { action: 'ask', risk, floor };
  if (ownDataTool(call.tool) && floor === null && context.level !== 'ask_always') return { action: 'allow', risk, floor };
  if (context.level === 'full_access') {
    if (floor !== null) return ask;
    const connector = connectorTool(call.tool);
    const kind = connector ? classifyConnectorCall(connector.name, call.input, call.hints, call.trustHints === true) : null;
    if (kind === 'send' || kind === 'destructive') return ask;
    if (context.tainted && risk === 'high') return ask;
    return { action: 'allow', risk, floor };
  }
  if (context.level !== 'just_do_it') return ask;
  if (floor !== null) return ask;
  if (risk === 'high') return ask;
  if (context.tainted && risk !== 'low') return ask;
  return { action: 'allow', risk, floor };
}
