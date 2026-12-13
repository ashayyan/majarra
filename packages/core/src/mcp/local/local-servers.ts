import { randomBytes } from 'node:crypto';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  LOCAL_MCP_ARGS_MAX,
  LOCAL_MCP_ARG_MAX,
  LOCAL_MCP_COMMAND_MAX,
  LOCAL_MCP_CWD_MAX,
  LOCAL_MCP_ENV_NAMES_MAX,
  LOCAL_MCP_NAME_MAX,
  LOCAL_MCP_SERVERS_MAX,
  isLocalEnvName,
  type LocalMcpErrorCode,
} from '@majarra/shared';
import { resolveCliCommand, type ResolveClaudeDeps } from '../../engines/claude/resolve-claude.js';
import { redactSecrets } from '../../secrets/redact.js';
import { MCP_BASE_ENV } from '../client/mcp-stdio.js';

/**
 * Local MCP servers (P6-B1, stdio): a tool server that runs as a program on the person's PC.
 *
 * Only the person adds one, in settings, and confirms the exact command line first; nothing a bot,
 * a page, a mail or a tool's output says can add or change one (no bridge tool reaches this store).
 * The program starts without a shell, with its arguments as a list, in the home folder or the one
 * chosen, with only the plain system variables plus the ones named here, whose values come from
 * the vault under their own labels. The store itself keeps names, never a value.
 */

export interface LocalServerSpec {
  readonly name: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly envNames: readonly string[];
  /** A full path, or null for the person's home folder. */
  readonly cwd: string | null;
}

export interface LocalServerInfo extends LocalServerSpec {
  readonly id: string;
  readonly enabled: boolean;
  readonly addedAt: string;
}

export class LocalServerError extends Error {
  constructor(readonly code: LocalMcpErrorCode) {
    super(code);
    this.name = 'LocalServerError';
  }
}

/**
 * Variables that change how a program, or the runtime under it, starts: these are never set from
 * the vault, whatever value is there (the plain system ones come from the PC as they are).
 */
const LOADER_ENV = new Set(
  [
    'NODE_OPTIONS',
    'NODE_PATH',
    'NODE_EXTRA_CA_CERTS',
    'ELECTRON_RUN_AS_NODE',
    'LD_PRELOAD',
    'LD_LIBRARY_PATH',
    'LD_AUDIT',
    'PYTHONPATH',
    'PYTHONHOME',
    'PYTHONSTARTUP',
    'PERL5LIB',
    'PERL5OPT',
    'RUBYLIB',
    'RUBYOPT',
    'JAVA_TOOL_OPTIONS',
    '_JAVA_OPTIONS',
    'JDK_JAVA_OPTIONS',
    'BASH_ENV',
    'ENV',
    'PROMPT_COMMAND',
    'PSMODULEPATH',
    ...MCP_BASE_ENV,
  ].map((n) => n.toUpperCase()),
);

/** Any control character (no file name or folder has one). */
const hasControl = (text: string): boolean => [...text].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f);
/** A NUL or a line break, which no single argument can carry through to a program on every OS. */
const hasBreak = (text: string): boolean => text.includes('\u0000') || text.includes('\r') || text.includes('\n');

function isFullPath(p: string): boolean {
  return path.posix.isAbsolute(p) || path.win32.isAbsolute(p);
}

/** Checks what the person typed; throws LocalServerError with the first problem. */
export function readLocalServerSpec(raw: LocalServerSpec, known: Iterable<string> = []): LocalServerSpec {
  const name = raw.name.trim();
  const command = raw.command.trim();
  if (name.length === 0 || name.length > LOCAL_MCP_NAME_MAX) throw new LocalServerError('LOCAL_MCP_COMMAND');
  if (command.length === 0 || command.length > LOCAL_MCP_COMMAND_MAX || hasControl(command)) {
    throw new LocalServerError('LOCAL_MCP_COMMAND');
  }
  if (raw.args.length > LOCAL_MCP_ARGS_MAX || raw.args.some((a) => a.length > LOCAL_MCP_ARG_MAX || hasBreak(a))) {
    throw new LocalServerError('LOCAL_MCP_COMMAND');
  }
  if (raw.envNames.length > LOCAL_MCP_ENV_NAMES_MAX) throw new LocalServerError('LOCAL_MCP_ENV_NAME');
  const seen = new Set<string>();
  for (const env of raw.envNames) {
    const upper = env.toUpperCase();
    // Windows matches variable names without case, so KEY and key would be one variable there.
    if (!isLocalEnvName(env) || seen.has(upper) || LOADER_ENV.has(upper) || upper.startsWith('DYLD_')) {
      throw new LocalServerError('LOCAL_MCP_ENV_NAME');
    }
    seen.add(upper);
  }
  const cwd = raw.cwd === null ? null : raw.cwd.trim();
  if (cwd !== null && (cwd.length === 0 || cwd.length > LOCAL_MCP_CWD_MAX || hasControl(cwd) || !isFullPath(cwd))) {
    throw new LocalServerError('LOCAL_MCP_CWD');
  }
  // A key typed into the command line would sit in plain text and show in the list: it belongs
  // in a variable, whose value goes from the clipboard into the vault.
  const values = [...known];
  if ([command, ...raw.args].some((part) => redactSecrets(part, { known: values }) !== part)) {
    throw new LocalServerError('LOCAL_MCP_SECRET_IN_ARGS');
  }
  return { name, command, args: [...raw.args], envNames: [...raw.envNames], cwd };
}

/** The vault label of one variable of one server. */
export function localEnvLabel(serverId: string, envName: string): string {
  return `mcp.${serverId.replace(/^local-/, 'local.')}.${envName.toLowerCase()}`;
}

/** The server's own variables from the vault, or null while any value is missing. */
export function localServerEnv(
  serverId: string,
  envNames: readonly string[],
  get: (label: string) => string | null,
): Record<string, string> | null {
  const env: Record<string, string> = {};
  for (const name of envNames) {
    const value = get(localEnvLabel(serverId, name));
    if (value === null || value === '') return null;
    env[name] = value;
  }
  return env;
}

/**
 * What to start, without a shell. A full path is used as it is. A bare name is looked up on PATH
 * the way a shell would; on Windows an npm/pnpm `.cmd` shim (npx, for example) is followed to the
 * node script it launches, so cmd.exe never runs. A `.cmd` or `.bat` file is refused: only cmd.exe
 * can run it, and its arguments would be read as a command line.
 */
export function resolveLocalCommand(command: string, args: readonly string[], deps: ResolveClaudeDeps): { command: string; args: string[] } {
  if (/\.(cmd|bat)$/i.test(command)) throw new LocalServerError('LOCAL_MCP_COMMAND');
  const bare = !command.includes('/') && !command.includes('\\') && !isFullPath(command);
  if (bare) {
    const found = resolveCliCommand(command, deps);
    if (found) return { command: found.command, args: [...found.prefixArgs, ...args] };
  }
  return { command, args: [...args] };
}

interface Row {
  id: string;
  name: string;
  command: string;
  args_json: string;
  env_names_json: string;
  cwd: string | null;
  enabled: number;
  created_at: string;
}

const strings = (json: string): string[] => {
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
};

const toInfo = (row: Row): LocalServerInfo => ({
  id: row.id,
  name: row.name,
  command: row.command,
  args: strings(row.args_json),
  envNames: strings(row.env_names_json).filter(isLocalEnvName),
  cwd: row.cwd,
  enabled: row.enabled === 1,
  addedAt: row.created_at,
});

export interface LocalServerStoreOptions {
  readonly db: DatabaseSync;
  readonly now?: () => Date;
}

/** The person's local servers (migration `local-mcp-servers`). Never holds a variable's value. */
export class LocalServerStore {
  readonly #db: DatabaseSync;
  readonly #now: () => Date;

  constructor(options: LocalServerStoreOptions) {
    this.#db = options.db;
    this.#now = options.now ?? (() => new Date());
  }

  list(): LocalServerInfo[] {
    const rows = this.#db.prepare('SELECT * FROM local_mcp_server ORDER BY created_at, id').all() as unknown as Row[];
    return rows.map(toInfo);
  }

  get(id: string): LocalServerInfo | null {
    const row = this.#db.prepare('SELECT * FROM local_mcp_server WHERE id = ?').get(id) as unknown as Row | undefined;
    return row ? toInfo(row) : null;
  }

  /** Keeps a checked spec (readLocalServerSpec), turned on. */
  add(spec: LocalServerSpec): LocalServerInfo {
    const count = (this.#db.prepare('SELECT count(*) AS n FROM local_mcp_server').get() as { n: number }).n;
    if (count >= LOCAL_MCP_SERVERS_MAX) throw new LocalServerError('LOCAL_MCP_TOO_MANY');
    const id = `local-${randomBytes(6).toString('hex')}`;
    const at = this.#now().toISOString();
    this.#db
      .prepare(
        'INSERT INTO local_mcp_server (id, name, command, args_json, env_names_json, cwd, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)',
      )
      .run(id, spec.name, spec.command, JSON.stringify(spec.args), JSON.stringify(spec.envNames), spec.cwd, at, at);
    return this.get(id) as LocalServerInfo;
  }

  setEnabled(id: string, enabled: boolean): LocalServerInfo | null {
    const changed = this.#db
      .prepare('UPDATE local_mcp_server SET enabled = ?, updated_at = ? WHERE id = ?')
      .run(enabled ? 1 : 0, this.#now().toISOString(), id).changes;
    return changed > 0 ? this.get(id) : null;
  }

  remove(id: string): boolean {
    return this.#db.prepare('DELETE FROM local_mcp_server WHERE id = ?').run(id).changes > 0;
  }
}
