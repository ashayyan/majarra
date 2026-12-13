import { randomUUID } from 'node:crypto';
import {
  LocalServerError,
  McpClient,
  McpError,
  localEnvLabel,
  localServerEnv,
  readLocalServerSpec,
  openStdioChannel,
  resolveLocalCommand,
  systemResolveDeps,
  type ConnectorTools,
  type LocalServerInfo,
  type LocalServerSpec,
  type LocalServerStore,
  type LocalToolSource,
  type ResolveClaudeDeps,
} from '@majarra/core';
import {
  LOCAL_MCP_SERVERS_MAX,
  MAX_SECRET_VALUE_BYTES,
  commandLineText,
  utf8Length,
  type LocalMcpPreview,
  type LocalMcpProblem,
  type LocalMcpView,
} from '@majarra/shared';
import { LocalMcpRuleError } from './ipc-router.js';

/**
 * Local MCP servers (P6-B1, stdio), main's side, for the localMcp.* channels.
 *
 * - Only the person adds one, from the connected apps screen: `preview` checks what they typed and
 *   shows the exact command line back; `add` saves that very preview, by its id, once, within ten
 *   minutes. No bridge tool, page, mail or tool output reaches these functions: only IPC from
 *   Majarra's own window does, and the IPC router refuses every other sender.
 * - A variable's value goes from the clipboard into the vault (the same way model API keys do),
 *   is never typed into the window, returned, logged or kept anywhere else.
 * - A server is started only once it is on and every value is in the vault; then ConnectorTools
 *   starts it (no shell, arguments as a list, the home folder or the chosen one, only the plain
 *   system variables plus its own) and offers its tools through the bridge, where the
 *   PolicyEngine judges each call. Turning it off, removing it or changing a value ends its
 *   process; quitting ends them all (ConnectorTools.close).
 * - A failure is shown as a plain kind (could not start, stopped, too slow, not an MCP server),
 *   never the program's own output, which is never logged either.
 */

export interface LocalMcpVault {
  get(label: string): string | null;
  put(label: string, value: string): Promise<void>;
  has(label: string): boolean;
  delete(label: string): boolean;
}

/** What to start: the typed program and arguments, the folder, and its own variables. */
export interface LocalStartPlan {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Record<string, string>;
}

export interface LocalMcpForIpc {
  list(): LocalMcpView[];
  preview(input: LocalServerSpec): LocalMcpPreview;
  add(confirmId: string): LocalMcpView;
  setEnabled(id: string, enabled: boolean): LocalMcpView;
  remove(id: string): { removed: boolean };
  pasteEnv(id: string, name: string): Promise<LocalMcpView>;
  check(id: string): Promise<LocalMcpView>;
}

export interface LocalMcp extends LocalMcpForIpc {
  /** For ConnectorTools.locals: the servers that are on and have every value. */
  sources(): LocalToolSource[];
  /** ConnectorTools.onListed. */
  listed(id: string, count: number): void;
  /** ConnectorTools.onProblem (ids of connected apps are ignored). */
  problem(id: string, code: string | undefined): void;
}

export interface LocalMcpOptions {
  readonly store: Pick<LocalServerStore, 'list' | 'get' | 'add' | 'setEnabled' | 'remove'>;
  /** Null while OS encryption is not available. */
  readonly vault: () => LocalMcpVault | null;
  readonly homeDir: string;
  readonly isDirectory: (path: string) => boolean;
  /** The vault's values, so a value typed into the arguments is refused too. */
  readonly known: () => Iterable<string>;
  readonly readClipboard: () => Promise<string> | string;
  readonly clearClipboard: () => void;
  /** Starts the server and connects. Default: resolve the program on PATH and run it over stdio. */
  readonly start?: (plan: LocalStartPlan, signal: AbortSignal) => Promise<McpClient>;
  /** ConnectorTools, once made (it is made with this service's sources). */
  readonly tools: () => Pick<ConnectorTools, 'forget' | 'probe'> | null;
  readonly resolveDeps?: () => ResolveClaudeDeps;
  readonly now?: () => number;
  readonly log: (entry: { event: string; code?: string }) => void;
  readonly audit?: (kind: 'secret_put' | 'secret_delete', summary: string) => void;
}

const PREVIEW_TTL_MS = 10 * 60_000;
const PREVIEWS_MAX = 5;

type Runtime = { readonly state: 'ready'; readonly tools: number } | { readonly state: 'failed'; readonly problem: LocalMcpProblem };

/** A failure in plain kinds; never the program's words. */
export function localProblem(code: string | undefined): LocalMcpProblem {
  switch (code) {
    case 'SPAWN_FAILED':
    case 'LOCAL_MCP_COMMAND':
      return 'start_failed';
    case 'TIMEOUT':
    case 'ABORTED':
      return 'timeout';
    case 'PROTOCOL':
    case 'TOO_LARGE':
    case 'RPC':
      return 'not_mcp';
    case 'CLOSED':
      return 'stopped';
    default:
      return 'start_failed';
  }
}

/** Turn the core's refusal into the IPC one: a code, never what was typed. */
function rule<T>(work: () => T): T {
  try {
    return work();
  } catch (error) {
    if (error instanceof LocalServerError) throw new LocalMcpRuleError(error.code);
    throw error;
  }
}

export function createLocalMcp(options: LocalMcpOptions): LocalMcp {
  const now = options.now ?? Date.now;
  const resolveDeps = options.resolveDeps ?? (() => systemResolveDeps());
  const previews = new Map<string, { readonly spec: LocalServerSpec; readonly at: number }>();
  const runtime = new Map<string, Runtime>();

  const start =
    options.start ??
    (async (plan: LocalStartPlan, signal: AbortSignal): Promise<McpClient> => {
      let resolved: { command: string; args: string[] };
      try {
        resolved = resolveLocalCommand(plan.command, plan.args, resolveDeps());
      } catch {
        throw new McpError('SPAWN_FAILED', 'The server could not be started');
      }
      const channel = await openStdioChannel({ command: resolved.command, args: resolved.args, cwd: plan.cwd, env: plan.env });
      return McpClient.connect(channel, { clientName: 'Majarra' }, signal);
    });

  const has = (label: string): boolean => {
    try {
      return options.vault()?.has(label) ?? false;
    } catch {
      return false;
    }
  };
  const get = (label: string): string | null => {
    try {
      return options.vault()?.get(label) ?? null;
    } catch {
      return null;
    }
  };

  const view = (info: LocalServerInfo): LocalMcpView => {
    const envNames = info.envNames.map((name) => ({ name, saved: has(localEnvLabel(info.id, name)) }));
    const run = runtime.get(info.id);
    let status: LocalMcpView['status'];
    if (!info.enabled) status = 'off';
    else if (envNames.some((e) => !e.saved)) status = 'needs_keys';
    else status = run === undefined ? 'not_started' : run.state;
    return {
      id: info.id,
      name: info.name,
      command: info.command,
      args: [...info.args],
      cwd: info.cwd,
      envNames,
      commandLine: commandLineText(info.command, info.args),
      enabled: info.enabled,
      status,
      problem: status === 'failed' && run?.state === 'failed' ? run.problem : null,
      toolCount: status === 'ready' && run?.state === 'ready' ? run.tools : null,
      addedAt: info.addedAt,
    };
  };

  const must = (id: string): LocalServerInfo => {
    const info = options.store.get(id);
    if (!info) throw new LocalMcpRuleError('LOCAL_MCP_NOT_FOUND');
    return info;
  };

  /** Ends its process and forgets what it said; the next list starts it again if it is ready. */
  const restart = (id: string): void => {
    runtime.delete(id);
    options.tools()?.forget(id);
  };

  const sweep = (): void => {
    for (const [key, p] of previews) if (now() - p.at > PREVIEW_TTL_MS) previews.delete(key);
  };

  return {
    list: () => options.store.list().map(view),

    preview(input) {
      const spec = rule(() => readLocalServerSpec(input, options.known()));
      if (spec.cwd !== null && !options.isDirectory(spec.cwd)) throw new LocalMcpRuleError('LOCAL_MCP_CWD');
      // A .cmd or .bat file needs cmd.exe: refused here, before the person confirms anything.
      rule(() => resolveLocalCommand(spec.command, spec.args, { ...resolveDeps(), isFile: () => false }));
      if (options.store.list().length >= LOCAL_MCP_SERVERS_MAX) throw new LocalMcpRuleError('LOCAL_MCP_TOO_MANY');
      sweep();
      while (previews.size >= PREVIEWS_MAX) {
        const oldest = previews.keys().next().value;
        if (oldest === undefined) break;
        previews.delete(oldest);
      }
      const confirmId = randomUUID();
      previews.set(confirmId, { spec, at: now() });
      return {
        confirmId,
        name: spec.name,
        commandLine: commandLineText(spec.command, spec.args),
        folder: spec.cwd ?? options.homeDir,
        envNames: [...spec.envNames],
      };
    },

    add(confirmId) {
      sweep();
      const pending = previews.get(confirmId);
      previews.delete(confirmId);
      if (!pending) throw new LocalMcpRuleError('LOCAL_MCP_CONFIRM_EXPIRED');
      const info = rule(() => options.store.add(pending.spec));
      options.log({ event: 'local-mcp-added' });
      return view(info);
    },

    setEnabled(id, enabled) {
      must(id);
      const info = options.store.setEnabled(id, enabled);
      if (!info) throw new LocalMcpRuleError('LOCAL_MCP_NOT_FOUND');
      restart(id);
      options.log({ event: enabled ? 'local-mcp-on' : 'local-mcp-off' });
      return view(info);
    },

    remove(id) {
      const info = options.store.get(id);
      if (!info) return { removed: false };
      restart(id);
      const vault = options.vault();
      for (const name of info.envNames) {
        try {
          if (vault?.delete(localEnvLabel(id, name))) options.audit?.('secret_delete', `${info.name}: ${name}`);
        } catch {
          // The row goes either way; an orphan value has no server to reach.
        }
      }
      const removed = options.store.remove(id);
      options.log({ event: 'local-mcp-removed' });
      return { removed };
    },

    async pasteEnv(id, name) {
      const info = must(id);
      if (!info.envNames.includes(name)) throw new LocalMcpRuleError('LOCAL_MCP_ENV_NAME');
      const vault = options.vault();
      if (!vault) throw new LocalMcpRuleError('LOCAL_MCP_VAULT_CLOSED');
      let text: string;
      try {
        text = (await options.readClipboard()).trim();
      } catch {
        text = '';
      }
      if (text.length === 0) throw new LocalMcpRuleError('LOCAL_MCP_CLIPBOARD_EMPTY');
      // One value on one line: copied text with line breaks is more than a key.
      if (text.includes('\n') || text.includes('\r') || text.includes('\u0000') || utf8Length(text) > MAX_SECRET_VALUE_BYTES) throw new LocalMcpRuleError('LOCAL_MCP_VALUE_SHAPE');
      await vault.put(localEnvLabel(id, name), text);
      try {
        options.clearClipboard();
      } catch {
        // The value is saved either way.
      }
      options.audit?.('secret_put', `${info.name}: ${name}`);
      options.log({ event: 'local-mcp-value-saved' });
      restart(id);
      return view(info);
    },

    async check(id) {
      const info = must(id);
      const before = view(info);
      if (before.status === 'off' || before.status === 'needs_keys') return before;
      const tools = options.tools();
      if (tools) {
        const out = await tools.probe(id);
        if (out.ok) runtime.set(id, { state: 'ready', tools: out.tools });
        else if (out.code !== 'NOT_FOUND') runtime.set(id, { state: 'failed', problem: localProblem(out.code) });
      }
      const after = options.store.get(id);
      if (!after) throw new LocalMcpRuleError('LOCAL_MCP_NOT_FOUND');
      return view(after);
    },

    sources() {
      const out: LocalToolSource[] = [];
      for (const info of options.store.list()) {
        if (!info.enabled) continue;
        const env = localServerEnv(info.id, info.envNames, get);
        if (env === null) continue;
        const plan: LocalStartPlan = { command: info.command, args: info.args, cwd: info.cwd ?? options.homeDir, env };
        out.push({ id: info.id, name: info.name, open: (signal) => start(plan, signal) });
      }
      return out;
    },

    listed(id, count) {
      if (id.startsWith('local-')) runtime.set(id, { state: 'ready', tools: count });
    },

    problem(id, code) {
      // A tool's own error (RPC) is not the server failing.
      if (!id.startsWith('local-') || code === 'RPC') return;
      runtime.set(id, { state: 'failed', problem: localProblem(code) });
      options.log({ event: 'local-mcp-failed', code: localProblem(code) });
    },
  };
}
