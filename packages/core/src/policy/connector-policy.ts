import type { McpToolHints } from '../mcp/client/mcp-client.js';

/**
 * Connector tools (P6-B4): what an MCP tool from a connected app does, for the approval policy.
 *
 * | kind        | what it is                                             | policy risk |
 * |-------------|--------------------------------------------------------|-------------|
 * | read        | gets, lists, searches; changes nothing                 | low         |
 * | write       | creates, edits, moves, books, pays…                    | high        |
 * | send        | reaches another person: email, message, post, invite…  | high        |
 * | destructive | deletes, archives, revokes, cancels…                   | high        |
 * | unknown     | anything we cannot show to be a read                   | high        |
 *
 * So reads run under just_do_it even after the thread read untrusted content (a connector read
 * goes to the person's own account), and every write, send and unknown tool asks, at every level.
 *
 * The name decides first. A server's hints (MCP ToolAnnotations) are untrusted: they can only move
 * a tool toward asking (readOnlyHint false or destructiveHint true), never make a write a read.
 * readOnlyHint true counts only for a name with no verb we know, and only when the caller trusts
 * that server's hints (a tested connector, P11-B3); a community server's hints never lower risk.
 */
export type ConnectorKind = 'read' | 'write' | 'send' | 'destructive' | 'unknown';

/**
 * `mcp__<server>__<tool>`: the server and the tool's own name, or null for any other tool. A
 * connected app's tool reached through Majarra's bridge is `mcp__majarra__<app>__<tool>` (P11-B3):
 * its name is the part after the app, so an app called "List" or "Get" never makes a write read
 * as a read.
 */
export function connectorTool(tool: string): { readonly server: string; readonly name: string } | null {
  const match = /^mcp__([^_].*?)__(.+)$/.exec(tool);
  if (!match || match[1] === undefined || match[2] === undefined) return null;
  if (match[1] === 'majarra') {
    const app = /^([a-z0-9]+)__(.+)$/.exec(match[2]);
    if (app?.[1] !== undefined && app[2] !== undefined) return { server: `majarra/${app[1]}`, name: app[2] };
  }
  return { server: match[1], name: match[2] };
}

/** The words of a tool name: split on _ - . / space and camelCase, lower case. */
export function toolWords(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter((w) => w.length > 0)
    .map((w) => w.toLowerCase());
}

const SEND = new Set([
  'send',
  'reply',
  'respond',
  'forward',
  'post',
  'publish',
  'tweet',
  'email',
  'mail',
  'message',
  'dm',
  'chat',
  'comment',
  'mention',
  'invite',
  'share',
  'notify',
  'broadcast',
  'announce',
  'react',
  'submit',
  'sms',
  'call',
  'dial',
]);

const DESTRUCTIVE = new Set([
  'delete',
  'remove',
  'rm',
  'drop',
  'destroy',
  'purge',
  'erase',
  'wipe',
  'trash',
  'archive',
  'revoke',
  'cancel',
  'terminate',
  'unsubscribe',
  'unpublish',
  'reset',
  'truncate',
  'kill',
  'ban',
  'block',
  'disable',
  'deactivate',
  'refund',
]);

const WRITE = new Set([
  'create',
  'new',
  'add',
  'insert',
  'append',
  'write',
  'update',
  'edit',
  'modify',
  'change',
  'set',
  'put',
  'patch',
  'upsert',
  'save',
  'upload',
  'import',
  'move',
  'rename',
  'copy',
  'duplicate',
  'assign',
  'unassign',
  'label',
  'tag',
  'merge',
  'close',
  'reopen',
  'resolve',
  'approve',
  'reject',
  'accept',
  'decline',
  'schedule',
  'reschedule',
  'book',
  'reserve',
  'order',
  'buy',
  'purchase',
  'pay',
  'charge',
  'transfer',
  'checkout',
  'subscribe',
  'register',
  'deploy',
  'release',
  'run',
  'exec',
  'execute',
  'trigger',
  'start',
  'stop',
  'restart',
  'enable',
  'activate',
  'install',
  'configure',
  'grant',
  'link',
  'connect',
  'sync',
  'commit',
  'push',
  'fork',
  'star',
  'pin',
  'mark',
  'complete',
  'toggle',
  'generate',
  'fill',
  'sign',
]);

const READ = new Set([
  'get',
  'list',
  'search',
  'find',
  'query',
  'read',
  'fetch',
  'lookup',
  'look',
  'view',
  'show',
  'describe',
  'count',
  'check',
  'retrieve',
  'browse',
  'download',
  'export',
  'inspect',
  'preview',
  'status',
  'info',
  'details',
  'summary',
  'summarize',
]);

const VERBS: readonly (readonly [ReadonlySet<string>, ConnectorKind])[] = [
  [SEND, 'send'],
  [DESTRUCTIVE, 'destructive'],
  [WRITE, 'write'],
  [READ, 'read'],
];

/** The kind the name's first verb gives (`gmail_send_message`: send; `list_messages`: read), or null. */
function verbKind(words: readonly string[]): ConnectorKind | null {
  for (const word of words) {
    for (const [set, kind] of VERBS) if (set.has(word)) return kind;
  }
  return null;
}

/**
 * What a connector tool does (see the table above). The first verb in its name decides, because a
 * product or a noun can come first (`gmail_send_message`) and a noun can follow (`list_messages`).
 * Anything we cannot show to be a read is not one.
 */
export function classifyConnectorTool(name: string, hints: McpToolHints = {}, trustHints = false): ConnectorKind {
  const kind = verbKind(toolWords(name));
  if (kind === 'send') return 'send';
  if (kind === 'destructive' || hints.destructive === true) return 'destructive';
  if (kind === 'write') return 'write';
  // A server that says the tool is not read-only is believed: that only asks more.
  if (hints.readOnly === false) return 'unknown';
  if (kind === 'read') return 'read';
  if (trustHints && hints.readOnly === true) return 'read';
  return 'unknown';
}

/** Argument names that put other people on an event or item: they get an invite or an update. */
const GUEST_KEYS = new Set(['attendees', 'guests', 'invitees', 'addattendees', 'add_attendees', 'participants']);

/**
 * True when a call's arguments name at least one guest (P6-B3): a calendar event with attendees
 * mails them, so creating or moving it reaches other people like a send. Looks two levels deep
 * (`{ event: { attendees: [...] } }`); an empty list or empty text is no guest.
 */
export function invitesOthers(input: unknown, depth = 0): boolean {
  if (typeof input !== 'object' || input === null || Array.isArray(input) || depth > 2) return false;
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (GUEST_KEYS.has(key.toLowerCase())) {
      if (Array.isArray(value) ? value.length > 0 : typeof value === 'string' ? value.trim() !== '' : value !== null && value !== undefined && value !== false) return true;
    } else if (invitesOthers(value, depth + 1)) return true;
  }
  return false;
}

/** classifyConnectorTool, with a write that invites guests counted as a send (it reaches them). */
export function classifyConnectorCall(name: string, input: unknown, hints: McpToolHints = {}, trustHints = false): ConnectorKind {
  const kind = classifyConnectorTool(name, hints, trustHints);
  return kind === 'write' && invitesOthers(input) ? 'send' : kind;
}
