import { z } from 'zod';

/**
 * Local MCP servers (P6-B1, stdio): a tool server that runs as a program on the person's PC.
 *
 * Only the person adds one, in the connected apps screen: they type a name, the program and its
 * arguments, and optionally the names of environment variables whose values come from the vault
 * (pasted from the clipboard in main, never typed here). Main shows the exact command line back
 * (`localMcp.preview`) and saves it only when the person confirms that same preview
 * (`localMcp.add` takes the preview's id and nothing else), so what runs is what they saw.
 * No request or answer carries a variable's value: every schema is strict.
 */

export const LOCAL_MCP_NAME_MAX = 100;
export const LOCAL_MCP_COMMAND_MAX = 1000;
export const LOCAL_MCP_ARG_MAX = 2000;
export const LOCAL_MCP_ARGS_MAX = 64;
export const LOCAL_MCP_ENV_NAMES_MAX = 20;
export const LOCAL_MCP_CWD_MAX = 1000;
/** Most local servers kept at once. */
export const LOCAL_MCP_SERVERS_MAX = 20;

/** An environment variable's name: a letter or _ first, then letters, digits and _; at most 40. */
export const LOCAL_ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;

export function isLocalEnvName(value: unknown): value is string {
  return typeof value === 'string' && LOCAL_ENV_NAME_PATTERN.test(value);
}

/**
 * The command line as the person reads it: each part as is, or in double quotes (with \" inside)
 * when it is empty or holds a space or a quote. Only for showing: the program is started with the
 * parts as a list, never through a shell.
 */
export function commandLineText(command: string, args: readonly string[]): string {
  return [command, ...args].map((part) => (part === '' || /[\s"]/.test(part) ? `"${part.replace(/"/g, '\\"')}"` : part)).join(' ');
}

/**
 * Where a server stands: turned off; waiting for a variable's value; saved but not started yet;
 * running with its tools offered; or failed (see `problem`).
 */
export const LOCAL_MCP_STATUSES = Object.freeze(['off', 'needs_keys', 'not_started', 'ready', 'failed'] as const);
export type LocalMcpStatus = (typeof LOCAL_MCP_STATUSES)[number];

/**
 * Why a server failed, in plain kinds: the program could not be started (not found, not allowed),
 * it stopped, it did not answer in time, or it answered but not as an MCP server. Never the
 * program's own output.
 */
export const LOCAL_MCP_PROBLEMS = Object.freeze(['start_failed', 'stopped', 'timeout', 'not_mcp'] as const);
export type LocalMcpProblem = (typeof LOCAL_MCP_PROBLEMS)[number];

/**
 * Refusals: a program that cannot be used, a folder that is not there, a bad variable name, an
 * argument that looks like a secret (it belongs in a variable), a preview that ran out or was used,
 * too many servers, an empty clipboard, copied text that is not one value (more than one line, or
 * too long), an unknown server, or no OS encryption for the values.
 */
export const LOCAL_MCP_ERROR_CODES = Object.freeze([
  'LOCAL_MCP_COMMAND',
  'LOCAL_MCP_CWD',
  'LOCAL_MCP_ENV_NAME',
  'LOCAL_MCP_SECRET_IN_ARGS',
  'LOCAL_MCP_CONFIRM_EXPIRED',
  'LOCAL_MCP_TOO_MANY',
  'LOCAL_MCP_CLIPBOARD_EMPTY',
  'LOCAL_MCP_VALUE_SHAPE',
  'LOCAL_MCP_NOT_FOUND',
  'LOCAL_MCP_VAULT_CLOSED',
] as const);
export type LocalMcpErrorCode = (typeof LOCAL_MCP_ERROR_CODES)[number];

const nameSchema = z.string().trim().min(1).max(LOCAL_MCP_NAME_MAX);
const commandSchema = z.string().trim().min(1).max(LOCAL_MCP_COMMAND_MAX);
const argSchema = z.string().max(LOCAL_MCP_ARG_MAX);
const envNameSchema = z.string().regex(LOCAL_ENV_NAME_PATTERN);
const cwdSchema = z.string().trim().min(1).max(LOCAL_MCP_CWD_MAX);
const idSchema = z.string().regex(/^local-[0-9a-f]{12}$/);

export const localMcpViewSchema = z.strictObject({
  id: idSchema,
  name: z.string().min(1).max(LOCAL_MCP_NAME_MAX),
  command: z.string().min(1).max(LOCAL_MCP_COMMAND_MAX),
  args: z.array(argSchema).max(LOCAL_MCP_ARGS_MAX),
  /** The folder it runs in; null: the person's home folder. */
  cwd: z.string().max(LOCAL_MCP_CWD_MAX).nullable(),
  /** Each variable and whether its value is in the vault. Never the value. */
  envNames: z.array(z.strictObject({ name: envNameSchema, saved: z.boolean() })).max(LOCAL_MCP_ENV_NAMES_MAX),
  commandLine: z.string().max(LOCAL_MCP_COMMAND_MAX + LOCAL_MCP_ARGS_MAX * (LOCAL_MCP_ARG_MAX + 3) + 3),
  enabled: z.boolean(),
  status: z.enum(LOCAL_MCP_STATUSES),
  problem: z.enum(LOCAL_MCP_PROBLEMS).nullable(),
  /** How many tools it offers, once it ran. */
  toolCount: z.number().int().nonnegative().nullable(),
  addedAt: z.string().min(1).max(40),
});
export type LocalMcpView = z.output<typeof localMcpViewSchema>;

export const localMcpPreviewSchema = z.strictObject({
  /** Hand this back to localMcp.add to save exactly what was shown. Good for ten minutes, once. */
  confirmId: z.uuid(),
  name: z.string().min(1).max(LOCAL_MCP_NAME_MAX),
  commandLine: z.string().max(LOCAL_MCP_COMMAND_MAX + LOCAL_MCP_ARGS_MAX * (LOCAL_MCP_ARG_MAX + 3) + 3),
  /** The folder it will run in, the home folder spelled out when none was given. */
  folder: z.string().min(1).max(LOCAL_MCP_CWD_MAX),
  envNames: z.array(envNameSchema).max(LOCAL_MCP_ENV_NAMES_MAX),
});
export type LocalMcpPreview = z.output<typeof localMcpPreviewSchema>;

export const localMcpRequestSchemas = {
  'localMcp.list': z.strictObject({}),
  /** Checks the details and shows the command line back; saves nothing. */
  'localMcp.preview': z.strictObject({
    name: nameSchema,
    command: commandSchema,
    args: z.array(argSchema).max(LOCAL_MCP_ARGS_MAX),
    envNames: z.array(envNameSchema).max(LOCAL_MCP_ENV_NAMES_MAX),
    cwd: cwdSchema.nullable(),
  }),
  /** Saves the confirmed preview, as it was shown. */
  'localMcp.add': z.strictObject({ confirmId: z.uuid() }),
  'localMcp.setEnabled': z.strictObject({ id: idSchema, enabled: z.boolean() }),
  /** Stops it and deletes it with its variables' values. */
  'localMcp.remove': z.strictObject({ id: idSchema }),
  /** Main reads the clipboard once, keeps the text as this variable's value and clears the clipboard. */
  'localMcp.pasteEnv': z.strictObject({ id: idSchema, name: envNameSchema }),
  /** Starts it now (again) and lists its tools, to show whether it works. */
  'localMcp.check': z.strictObject({ id: idSchema }),
} as const;

export const localMcpResponseSchemas = {
  'localMcp.list': z.strictObject({ servers: z.array(localMcpViewSchema).max(LOCAL_MCP_SERVERS_MAX) }),
  'localMcp.preview': localMcpPreviewSchema,
  'localMcp.add': localMcpViewSchema,
  'localMcp.setEnabled': localMcpViewSchema,
  'localMcp.remove': z.strictObject({ removed: z.boolean() }),
  'localMcp.pasteEnv': localMcpViewSchema,
  'localMcp.check': localMcpViewSchema,
} as const;

export type LocalMcpChannel = keyof typeof localMcpRequestSchemas;
export type LocalMcpListResponse = z.output<(typeof localMcpResponseSchemas)['localMcp.list']>;
export type LocalMcpRemoveResponse = z.output<(typeof localMcpResponseSchemas)['localMcp.remove']>;
