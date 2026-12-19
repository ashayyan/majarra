import { z } from 'zod';

/**
 * Machines (owner, 2026-12-19): the places a bot can work. `local` is this PC and is never
 * stored. `wsl` is a WSL distro on this Windows PC, `ssh` a Linux or Windows server reached with
 * the system `ssh` and the person's own key or ssh agent, `docker` a running container reached
 * with the system `docker` (optionally through a Docker context for a remote engine).
 *
 * Majarra never stores a password and never reads a key file: an `ssh` machine keeps only the
 * key file's path, handed to `ssh -i`. Every field that reaches a command line is checked here
 * against a narrow pattern, and main builds the command as separate arguments (never one string
 * for a local shell); a remote shell gets each argument quoted.
 */

export const MACHINE_KINDS = ['local', 'wsl', 'ssh', 'docker'] as const;
export type MachineKind = (typeof MACHINE_KINDS)[number];

/** The machine every bot and chat works on until the person picks another. */
export const LOCAL_MACHINE_ID = 'local';

/** Most machines the person may add. */
export const MACHINES_MAX = 32;

/** CLIs a machine check looks for, as their command names there. */
export const MACHINE_CLIS = ['claude', 'codex', 'copilot', 'opencode', 'agy', 'grok', 'cursor-agent'] as const;
export type MachineCli = (typeof MACHINE_CLIS)[number];

export const SSH_OS = ['linux', 'windows'] as const;
export type SshOs = (typeof SSH_OS)[number];

/** A shown name; never put on a command line. */
export const machineNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(40)
  // eslint-disable-next-line no-control-regex
  .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), { message: 'No control characters' });

/** A WSL distro name as `wsl.exe -l -q` lists it. */
export const WSL_DISTRO = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** A host name, IPv4 address or bracket-less IPv6 address; never starts with `-`. */
export const SSH_HOST = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$|^[0-9A-Fa-f:]{2,45}$/;
/** A user name on the server: letters, digits, `_`, `.`, `-`; never starts with `-`. */
export const SSH_USER = /^[A-Za-z_][A-Za-z0-9_.-]{0,31}$/;
/** A container name or id, or a Docker context name, as Docker allows them. */
export const DOCKER_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

/** An absolute POSIX folder (`/home/me/work`). */
export function isPosixFolder(value: string): boolean {
  return value.length <= 260 && value.startsWith('/') && !CONTROL.test(value) && !value.split('/').includes('..');
}

/** An absolute Windows folder (`C:\\Users\\me\\work`), with no character cmd.exe treats as syntax. */
export function isWindowsFolder(value: string): boolean {
  return value.length <= 260 && /^[A-Za-z]:\\/.test(value) && !CONTROL.test(value) && !/["%^&|<>!]/.test(value) && !value.split('\\').includes('..');
}

/** An absolute key file path on this PC: only handed to `ssh -i`, never opened by Majarra. */
export function isKeyFilePath(value: string): boolean {
  if (value.length > 260 || CONTROL.test(value) || value.startsWith('-')) return false;
  return value.startsWith('/') || /^[A-Za-z]:\\/.test(value);
}

const posixFolder = z.string().refine(isPosixFolder, { message: 'An absolute folder like /home/me/work' });

const sshShape = {
  kind: z.literal('ssh'),
  host: z.string().max(253).regex(SSH_HOST),
  port: z.int().min(1).max(65_535),
  user: z.string().regex(SSH_USER),
  /** Null: the person's ssh agent or ssh config picks the key. */
  keyFile: z.string().refine(isKeyFilePath, { message: 'An absolute path' }).nullable(),
  os: z.enum(SSH_OS),
  /** Where the bot works there: an absolute folder on that server. */
  workdir: z.string().max(260),
};

const sshWorkdirFits = (m: { os: SshOs; workdir: string }): boolean =>
  m.os === 'linux' ? isPosixFolder(m.workdir) : isWindowsFolder(m.workdir);

/** What the person fills in to add a machine. */
export const machineDraftSchema = z.discriminatedUnion('kind', [
  z.strictObject({ name: machineNameSchema, kind: z.literal('wsl'), distro: z.string().regex(WSL_DISTRO) }),
  z.strictObject({ name: machineNameSchema, ...sshShape }).refine(sshWorkdirFits, { message: 'An absolute folder on that server', path: ['workdir'] }),
  z.strictObject({
    name: machineNameSchema,
    kind: z.literal('docker'),
    container: z.string().regex(DOCKER_NAME),
    /** A Docker context for a remote engine; null: the default one. */
    context: z.string().regex(DOCKER_NAME).nullable(),
    /** Where the bot works inside the container. */
    workdir: posixFolder,
  }),
]);
export type MachineDraft = z.output<typeof machineDraftSchema>;

const stored = { id: z.uuid(), name: z.string().max(40), createdAt: z.string().max(64) };

export const machineSchema = z.discriminatedUnion('kind', [
  z.strictObject({ ...stored, kind: z.literal('wsl'), distro: z.string().max(64) }),
  z.strictObject({
    ...stored,
    kind: z.literal('ssh'),
    host: z.string().max(253),
    port: z.int(),
    user: z.string().max(32),
    keyFile: z.string().max(260).nullable(),
    os: z.enum(SSH_OS),
    workdir: z.string().max(260),
  }),
  z.strictObject({
    ...stored,
    kind: z.literal('docker'),
    container: z.string().max(128),
    context: z.string().max(128).nullable(),
    workdir: z.string().max(260),
  }),
]);
export type Machine = z.output<typeof machineSchema>;

export const MACHINE_PROBLEMS = [
  /** wsl.exe, ssh or docker is not on this PC. */
  'tool_missing',
  /** No answer from the host, the distro or the Docker engine in time. */
  'unreachable',
  /** The server's host key is not known yet: the person connects once from a terminal. */
  'host_key',
  /** The server refused the key (no password is ever tried). */
  'auth',
  /** No such container, or it is stopped. */
  'no_container',
  /** No such WSL distro. */
  'no_distro',
  'unknown',
] as const;
export type MachineProblem = (typeof MACHINE_PROBLEMS)[number];

/** A machine check: reachable, and which CLIs answer `command -v` / `where` there. Codes only. */
export const machineCheckSchema = z.strictObject({
  machineId: z.string().max(36),
  reachable: z.boolean(),
  os: z.enum(['linux', 'windows', 'other']).nullable(),
  clis: z.array(z.enum(MACHINE_CLIS)).max(MACHINE_CLIS.length),
  problem: z.enum(MACHINE_PROBLEMS).nullable(),
});
export type MachineCheck = z.output<typeof machineCheckSchema>;

/** Refusals the machine.* channels answer with (besides NOT_FOUND). */
export const MACHINE_ERROR_CODES = Object.freeze(['MACHINE_LIMIT', 'MACHINE_KEY_FILE'] as const);
export type MachineErrorCode = (typeof MACHINE_ERROR_CODES)[number];

const machineRef = z.union([z.literal(LOCAL_MACHINE_ID), z.uuid()]);
/** Null: this PC. */
const pick = z.uuid().nullable();

/** Only the person adds, removes or picks machines, from the window; none of it is on the MCP bridge. */
export const machineRequestSchemas = {
  'machine.list': z.strictObject({}),
  'machine.add': z.strictObject({ draft: machineDraftSchema }),
  'machine.remove': z.strictObject({ id: z.uuid() }),
  // Reachable? Which CLIs are there? Short timeouts; never prints what the machine said.
  'machine.check': z.strictObject({ id: machineRef }),
  // The WSL distros on this PC (`wsl.exe -l -q`); empty off Windows.
  'machine.wslDistros': z.strictObject({}),
  'machine.ofBot': z.strictObject({ botId: z.uuid() }),
  'machine.setForBot': z.strictObject({ botId: z.uuid(), machineId: pick }),
  // A chat's own pick wins over its bot's.
  'machine.ofThread': z.strictObject({ threadId: z.uuid() }),
  'machine.setForThread': z.strictObject({ threadId: z.uuid(), machineId: pick }),
} as const;

const botMachine = z.strictObject({ botId: z.uuid(), machineId: pick });
const threadMachine = z.strictObject({ threadId: z.uuid(), machineId: pick });

export const machineResponseSchemas = {
  'machine.list': z.strictObject({ machines: z.array(machineSchema).max(MACHINES_MAX) }),
  'machine.add': machineSchema,
  'machine.remove': z.strictObject({ machines: z.array(machineSchema).max(MACHINES_MAX) }),
  'machine.check': machineCheckSchema,
  'machine.wslDistros': z.strictObject({ available: z.boolean(), distros: z.array(z.string().regex(WSL_DISTRO)).max(64) }),
  'machine.ofBot': botMachine,
  'machine.setForBot': botMachine,
  'machine.ofThread': threadMachine,
  'machine.setForThread': threadMachine,
} as const;

export type MachineResponses = { [K in keyof typeof machineResponseSchemas]: z.output<(typeof machineResponseSchemas)[K]> };
export type MachineChannel = keyof typeof machineRequestSchemas;
