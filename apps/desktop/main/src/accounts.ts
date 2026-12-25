import { execFile, execFileSync, spawn, type SpawnOptions } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  ACP_BOT_ENGINES,
  AccountStoreError,
  MemoryCodexState,
  createAcpBotEngine,
  engineEnv,
  findAcpAgent,
  profileEnv,
  resolveAcpLaunch,
  type AcpEngine,
  type ResolveClaudeDeps,
  type CodexPlanSnapshot,
  type PlanReading,
  type AccountRecord,
  type AccountStore,
  type AccountSwitcher,
  type HandoverGit,
} from '@majarra/core';
import {
  SIGN_IN_KINDS,
  accountResponseSchemas,
  type AccountKind,
  type AccountSettings,
  type AccountSignInProblem,
  type AccountSignInState,
  type AccountsChatResponse,
  type AccountsListResponse,
  type AccountView,
} from '@majarra/shared';

/**
 * Accounts and handover in main (owner, 2026-12-17): the folders a profile's CLI keeps its sign-in
 * in, the terminal window for a profile's sign-in, HANDOVER.md in the chat's folder, the git state
 * the handover names, and the IPC face of the account store.
 *
 * A profile folder is made empty by Majarra and only ever passed to the CLI by its path (its own
 * documented variable). Majarra never reads, lists, copies or moves anything inside it.
 */

/** Each profile's folder: `<userData>/accounts/<account id>`. */
export function profileDirFor(base: string, accountId: string): string {
  return path.join(base, accountId);
}

/** Make the profile's folder (empty) so the CLI can keep its sign-in there. Never looks inside. */
export function ensureProfileDir(dir: string): void {
  mkdirSync(dir, { recursive: true });
}

/** The account id behind a profile folder, as profileDirFor made it. */
export function accountIdOfProfileDir(dir: string): string {
  return path.basename(dir);
}

/**
 * The login a terminal runs for each engine: the CLI's own, never anything of Majarra's
 * (owner, 2026-12-19: every subscription signs in with its own CLI, not an API key). Each was read
 * on the vendor's docs on 2026-12-19:
 * - claude: `claude auth login` (code.claude.com CLI reference).
 * - codex: `codex login` (OpenAI Codex CLI).
 * - copilot: `copilot login` (GitHub Docs, "Authenticating GitHub Copilot CLI").
 * - antigravity: `agy login` opens the browser for the Google sign-in (antigravity.google install page).
 * - grok: `grok login` (xAI Grok Build CLI reference).
 * - cursor: `cursor-agent login` (Cursor's own forum: the short `agent` name can be taken by
 *   Grok Build's `agent`, which would open the wrong sign-in). The Windows name of the
 *   cursor-agent command is unverified.
 */
export const LOGIN_COMMANDS: Readonly<Record<string, string>> = Object.freeze({
  claude: 'claude auth login',
  codex: 'codex login',
  copilot: 'copilot login',
  antigravity: 'agy login',
  grok: 'grok login',
  cursor: 'cursor-agent login',
});

/**
 * The CLI's own "am I signed in" command, where the vendor documents one that exits 0 when signed
 * in and 1 when not (read 2026-12-19): `claude auth status` (code.claude.com CLI reference),
 * `codex login status` (prints "Not logged in" and exits 1), `agy login --status` (antigravity.google
 * install page). Copilot, Grok Build and Cursor document none with exit codes, so their ACP agent
 * is asked instead (session/new; auth_required means signed out).
 */
export const STATUS_COMMANDS: Readonly<Record<string, readonly [string, readonly string[]]>> = Object.freeze({
  claude: ['claude', ['auth', 'status']],
  codex: ['codex', ['login', 'status']],
  antigravity: ['agy', ['login', '--status']],
});

/** Longest wait for one sign-in check. */
export const SIGN_IN_CHECK_MS = 10_000;
/** How long an ACP agent's own sign-in may stay open (its browser flow) before Majarra stops it. */
export const AGENT_SIGN_IN_MS = 5 * 60_000;
/** An auth method that fails this fast was not a sign-in the agent could run: open the terminal instead. */
const AGENT_SIGN_IN_GRACE_MS = 3_000;

export interface SignInProbeDeps {
  readonly platform: NodeJS.Platform;
  /** Runs a status command; resolves its exit code, 'missing' when the program is not there, or 'timeout'. */
  readonly run: (command: string, args: readonly string[], env: NodeJS.ProcessEnv, timeoutMs: number) => Promise<number | 'missing' | 'timeout'>;
  /** An ACP engine for the bot engine, or null when its CLI is not installed. */
  readonly acp: (engine: string) => Pick<AcpEngine, 'probeSignIn' | 'authMethods' | 'authenticate' | 'closeAll'> | null;
}

/**
 * Whether a subscription engine is signed in, asked of the CLI itself: its status command, else
 * its ACP agent, with the environment a turn has. Never reads a credential file. Short timeouts; never throws.
 */
export async function probeSignIn(engine: string, dir: string | null, deps: SignInProbeDeps): Promise<AccountSignInState> {
  try {
    const status = STATUS_COMMANDS[engine];
    if (status !== undefined) {
      const env = dir === null ? null : profileEnv(engine, dir);
      const code = await deps.run(status[0], status[1], { ...engineEnv(engine), ...(env ?? {}) }, SIGN_IN_CHECK_MS);
      if (code === 'missing') return 'not_installed';
      if (code === 'timeout') return 'unknown';
      // cmd.exe says 9009 for a program it cannot find.
      if (deps.platform === 'win32' && code === 9009) return 'not_installed';
      return code === 0 ? 'signed_in' : code === 1 ? 'signed_out' : 'unknown';
    }
    if (ACP_BOT_ENGINES[engine] === undefined) return 'unknown';
    const agent = deps.acp(engine);
    if (agent === null) return 'not_installed';
    try {
      return await agent.probeSignIn(SIGN_IN_CHECK_MS);
    } finally {
      void agent.closeAll().catch(() => undefined);
    }
  } catch {
    return 'unknown';
  }
}

/**
 * Ask an ACP agent to run its own advertised sign-in (it opens the vendor's page). Majarra passes
 * only the method id the agent named. True when the agent took it (signed in already, or its
 * sign-in is open); false when it advertises none or refused at once, so the terminal login runs
 * instead. The agent is stopped once its sign-in ends, or after AGENT_SIGN_IN_MS.
 */
export async function agentSignIn(engine: string, deps: Pick<SignInProbeDeps, 'acp'>): Promise<boolean> {
  if (ACP_BOT_ENGINES[engine] === undefined) return false;
  let agent: ReturnType<SignInProbeDeps['acp']>;
  try {
    agent = deps.acp(engine);
  } catch {
    return false;
  }
  if (agent === null) return false;
  const stop = (): void => void agent.closeAll().catch(() => undefined);
  try {
    const methods = await Promise.race([agent.authMethods(), wait(SIGN_IN_CHECK_MS).then(() => [] as const)]);
    const method = methods[0];
    if (method === undefined) {
      stop();
      return false;
    }
    const running = agent.authenticate(method.id).then(
      () => 'done' as const,
      () => 'failed' as const,
    );
    const early = await Promise.race([running, wait(AGENT_SIGN_IN_GRACE_MS).then(() => 'open' as const)]);
    if (early === 'failed') {
      stop();
      return false;
    }
    if (early === 'done') {
      stop();
      return true;
    }
    // Its browser sign-in is open: keep the agent until it ends, at most AGENT_SIGN_IN_MS.
    void Promise.race([running, wait(AGENT_SIGN_IN_MS)]).finally(stop);
    return true;
  } catch {
    stop();
    return false;
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}

/** The real probe deps: status commands through execFile, ACP agents found on PATH only. */
export function systemSignInDeps(resolveDeps: Pick<ResolveClaudeDeps, 'platform' | 'env' | 'homedir' | 'isFile'>, cwd: string): SignInProbeDeps {
  return {
    platform: process.platform,
    run: (command, args, env, timeoutMs) =>
      new Promise((resolve) => {
        // The command and its arguments are fixed above; a shell on Windows finds .cmd shims.
        execFile(
          command,
          [...args],
          { env, timeout: timeoutMs, windowsHide: true, shell: process.platform === 'win32' },
          (error) => {
            if (error === null) return resolve(0);
            const e = error as NodeJS.ErrnoException & { killed?: boolean; code?: number | string };
            if (e.code === 'ENOENT') return resolve('missing');
            if (e.killed === true) return resolve('timeout');
            resolve(typeof e.code === 'number' ? e.code : 'timeout');
          },
        ).stdout?.resume();
      }),
    acp: (engine) => {
      const agentId = ACP_BOT_ENGINES[engine];
      const agent = agentId === undefined ? undefined : findAcpAgent(agentId);
      if (agent === undefined || resolveAcpLaunch(agent, resolveDeps) === null) return null;
      return createAcpBotEngine(engine, { resolveDeps, cwd });
    },
  };
}

export interface TerminalDeps {
  readonly platform: NodeJS.Platform;
  readonly spawn: (command: string, args: readonly string[], options: SpawnOptions) => { unref(): void; on(event: 'error', fn: () => void): unknown };
  /** Whether a program is on PATH (Linux terminals). */
  readonly has: (program: string) => boolean;
}

const shQuote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;
const appleQuote = (s: string): string => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/**
 * Opens a terminal window that runs one line and stays open, with these variables on top of this
 * program's own. Returns a problem or null.
 */
export function openTerminalWith(line: string, env: Readonly<Record<string, string>> | null, deps: TerminalDeps, shell: 'cmd' | 'powershell' = 'cmd'): 'no_terminal' | 'failed' | null {
  const detached: SpawnOptions = { env: { ...process.env, ...env }, detached: true, stdio: 'ignore' };
  const open = (command: string, args: readonly string[], options = detached): null => {
    const child = deps.spawn(command, args, options);
    child.on('error', () => undefined);
    child.unref();
    return null;
  };
  try {
    if (deps.platform === 'win32') {
      // `start` opens a new console window; the variables ride in the environment only.
      const inside = shell === 'cmd' ? ['cmd.exe', '/k', line] : ['powershell.exe', '-NoExit', '-Command', `"${line}"`];
      return open('cmd.exe', ['/d', '/c', 'start', '""', ...inside], { ...detached, windowsVerbatimArguments: true });
    }
    if (deps.platform === 'darwin') {
      // Terminal.app starts a fresh login shell, so the variables go in the command it runs.
      const own = [...Object.entries(env ?? {}).map(([k, v]) => `${k}=${shQuote(v)}`), line].join(' ');
      return open('osascript', ['-e', `tell application "Terminal" to do script ${appleQuote(own)}`, '-e', 'tell application "Terminal" to activate']);
    }
    const terminals: readonly [string, readonly string[]][] = [
      ['x-terminal-emulator', ['-e', 'sh', '-c', `${line}; exec sh`]],
      ['gnome-terminal', ['--', 'sh', '-c', `${line}; exec sh`]],
      ['konsole', ['-e', 'sh', '-c', `${line}; exec sh`]],
      ['xterm', ['-e', 'sh', '-c', `${line}; exec sh`]],
    ];
    const found = terminals.find(([program]) => deps.has(program));
    return found === undefined ? 'no_terminal' : open(...found);
  } catch {
    return 'failed';
  }
}

/**
 * Open a terminal window running the CLI's own login, pointed at the profile folder when there
 * is one. The person signs in there; nothing of it reaches Majarra. Returns a problem or null.
 */
export function openLoginTerminal(engine: string, dir: string | null, deps: TerminalDeps): AccountSignInProblem | null {
  const login = LOGIN_COMMANDS[engine];
  if (login === undefined) return 'not_a_profile';
  const env = dir === null ? null : profileEnv(engine, dir);
  if (dir !== null && env === null) return 'not_a_profile';
  return openTerminalWith(login, env, deps);
}

/** The real terminal deps. */
export function systemTerminalDeps(): TerminalDeps {
  return {
    platform: process.platform,
    spawn: (command, args, options) => spawn(command, [...args], options),
    has: (program) => {
      try {
        execFileSync('which', [program], { stdio: 'ignore', timeout: 2000 });
        return true;
      } catch {
        return false;
      }
    },
  };
}

/** What a Codex profile's rate-limit snapshot says of its plan: the fuller window, and whether it is out of room. */
export function codexReading(snap: CodexPlanSnapshot): PlanReading {
  const windows = [snap.primary, snap.secondary].filter((w): w is NonNullable<typeof w> => w !== null);
  const top = windows.reduce<(typeof windows)[number] | null>((a, w) => (a === null || w.usedPercent > a.usedPercent ? w : a), null);
  return {
    usedPercent: top?.usedPercent ?? null,
    windowMins: top?.windowDurationMins ?? null,
    resetsAt: top?.resetsAt != null ? top.resetsAt * 1000 : null,
    limited: snap.limitReached !== null || windows.some((w) => w.usedPercent >= 100),
  };
}

/**
 * A Codex profile's own state: its threads live only as long as the app (another profile's saved
 * thread ids would not resume here), and its plan snapshots become the account's readings.
 */
export class ProfileCodexState extends MemoryCodexState {
  constructor(private readonly onReading: (reading: PlanReading) => void) {
    super();
  }

  override setPlan(plan: CodexPlanSnapshot): void {
    super.setPlan(plan);
    try {
      this.onReading(codexReading(plan));
    } catch {
      // Readings are for the meter and the switch only.
    }
  }
}

/** Write HANDOVER.md into the chat's folder (its worktree, else its own folder under the workspace). */
export function writeHandoverFile(folder: string, text: string): string {
  mkdirSync(folder, { recursive: true });
  const file = path.join(folder, 'HANDOVER.md');
  writeFileSync(file, text, { encoding: 'utf8' });
  return file;
}

/** The chat folder's git state, or null when it is not a git folder. Short timeouts; never throws. */
export function gitState(cwd: string | null, run: (args: readonly string[], cwd: string) => string = gitRun): HandoverGit | null {
  if (cwd === null) return null;
  try {
    const branch = run(['rev-parse', '--abbrev-ref', 'HEAD'], cwd).trim() || null;
    let commit: string | null = null;
    try {
      commit = run(['log', '-1', '--format=%h %s'], cwd).trim() || null;
    } catch {
      commit = null;
    }
    const files = run(['status', '--porcelain'], cwd)
      .split(/\r?\n/)
      .map((l) => l.slice(3).trim())
      .filter((l) => l.length > 0);
    return { branch, commit, files };
  } catch {
    return null;
  }
}

function gitRun(args: readonly string[], cwd: string): string {
  return execFileSync('git', [...args], { cwd, encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
}

/** What the accounts.* handlers call. */
export interface AccountsForIpc {
  list(botId?: string): AccountsListResponse;
  add(input: { kind: AccountKind; engine: string; label: string; planName?: string; ownProfile?: boolean }): { account: AccountView };
  update(input: {
    accountId: string;
    label?: string;
    planName?: string | null;
    limitPercent?: number;
    capUsd?: number | null;
    capTokens?: number | null;
  }): { account: AccountView };
  remove(accountId: string): { removed: boolean };
  reorder(accountIds: readonly string[], botId?: string): void;
  setSettings(patch: Partial<AccountSettings>): AccountSettings;
  signIn(accountId: string): Promise<{ opened: boolean; problem: AccountSignInProblem | null }>;
  /** Ask each subscription account's CLI whether it is signed in (all of them without an id). */
  checkSignIn(accountId?: string): Promise<{ results: { accountId: string; state: AccountSignInState }[] }>;
  chat(threadId: string): AccountsChatResponse;
  answerSwitch(threadId: string, switchNow: boolean): { switched: boolean };
  openHandover(threadId: string): Promise<{ opened: boolean }>;
}

/** Kinds whose CLI signs in for the person (SIGN_IN_KINDS in shared). */
function signsIn(kind: AccountKind): boolean {
  return (SIGN_IN_KINDS as readonly string[]).includes(kind);
}

/** Thrown for an account or bot the request names that does not exist. */
export class AccountNotFound extends Error {
  constructor() {
    super('Account not found');
    this.name = 'AccountNotFound';
  }
}

export function createAccountsIpc(deps: {
  readonly store: AccountStore;
  readonly switcher: AccountSwitcher;
  readonly profileDir: (accountId: string) => string;
  readonly botExists: (botId: string) => boolean;
  readonly openLogin: (engine: string, dir: string | null) => AccountSignInProblem | null;
  readonly openFile: (file: string) => Promise<boolean>;
  /** Whether the engine's CLI is signed in (probeSignIn); absent: every check answers unknown. */
  readonly probeSignIn?: (engine: string, dir: string | null) => Promise<AccountSignInState>;
  /** Ask an ACP agent to run its own advertised sign-in (agentSignIn); absent: the terminal only. */
  readonly agentSignIn?: (engine: string) => Promise<boolean>;
}): AccountsForIpc {
  const { store, switcher } = deps;
  const view = (a: AccountRecord): AccountView => store.view(a);
  const known = <T>(fn: () => T): T => {
    try {
      return fn();
    } catch (error) {
      if (error instanceof AccountStoreError && error.code === 'ACCOUNT_NOT_FOUND') throw new AccountNotFound();
      throw error;
    }
  };
  const bot = (botId: string | undefined): string | undefined => {
    if (botId !== undefined && !deps.botExists(botId)) throw new AccountNotFound();
    return botId;
  };
  return {
    list: (botId) => {
      const { accounts, ownOrder } = store.ordered(bot(botId));
      return accountResponseSchemas['accounts.list'].parse({ accounts: accounts.map(view), ownOrder, settings: store.settings() });
    },
    add: (input) => {
      const account = store.add(input);
      if (account.ownProfile) ensureProfileDir(deps.profileDir(account.id));
      return { account: view(account) };
    },
    update: ({ accountId, ...patch }) => known(() => ({ account: view(store.update(accountId, patch)) })),
    remove: (accountId) => ({ removed: store.remove(accountId) }),
    reorder: (accountIds, botId) => known(() => store.reorder(accountIds, bot(botId))),
    setSettings: (patch) => store.setSettings(patch),
    signIn: async (accountId) => {
      const account = store.get(accountId);
      if (!account) throw new AccountNotFound();
      if (!signsIn(account.kind)) return { opened: false, problem: 'not_a_profile' };
      const dir = account.ownProfile ? deps.profileDir(account.id) : null;
      if (dir !== null) ensureProfileDir(dir);
      // An ACP agent's own advertised sign-in first; else the CLI's login in a terminal window.
      if (dir === null && deps.agentSignIn !== undefined && (await deps.agentSignIn(account.engine))) {
        store.setNeedsSignIn(account.id, false);
        return { opened: true, problem: null };
      }
      const problem = deps.openLogin(account.engine, dir);
      // The next run tries the account again; a refused sign-in marks it once more.
      if (problem === null) store.setNeedsSignIn(account.id, false);
      return { opened: problem === null, problem };
    },
    checkSignIn: async (accountId) => {
      let accounts: AccountRecord[];
      if (accountId !== undefined) {
        const one = store.get(accountId);
        if (!one) throw new AccountNotFound();
        accounts = [one];
      } else {
        accounts = store.ordered(undefined).accounts;
      }
      const checked = accounts.filter((a) => signsIn(a.kind));
      const results = await Promise.all(
        checked.map(async (a) => {
          let state: AccountSignInState;
          try {
            state = (await deps.probeSignIn?.(a.engine, a.ownProfile ? deps.profileDir(a.id) : null)) ?? 'unknown';
          } catch {
            state = 'unknown';
          }
          // Kept on the account; an unknown answer leaves what the last run said.
          try {
            if (state === 'signed_in') store.setNeedsSignIn(a.id, false);
            else if (state === 'signed_out') store.setNeedsSignIn(a.id, true);
          } catch {
            // The account went away meanwhile.
          }
          return { accountId: a.id, state };
        }),
      );
      return accountResponseSchemas['accounts.checkSignIn'].parse({ results });
    },
    chat: (threadId) => accountResponseSchemas['accounts.chat'].parse(switcher.chat(threadId)),
    answerSwitch: (threadId, switchNow) => ({ switched: switcher.answer(threadId, switchNow) }),
    openHandover: async (threadId) => {
      const file = switcher.handoverPath(threadId);
      if (file === null || !existsSync(file)) return { opened: false };
      return { opened: await deps.openFile(file) };
    },
  };
}
