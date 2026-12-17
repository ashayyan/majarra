import { execFileSync, spawn, type SpawnOptions } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  AccountStoreError,
  MemoryCodexState,
  profileEnv,
  type CodexPlanSnapshot,
  type PlanReading,
  type AccountRecord,
  type AccountStore,
  type AccountSwitcher,
  type HandoverGit,
} from '@majarra/core';
import {
  accountResponseSchemas,
  type AccountKind,
  type AccountSettings,
  type AccountSignInProblem,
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

/** The login a terminal runs for each engine: the CLI's own, never anything of Majarra's. */
const LOGIN_COMMANDS: Readonly<Record<string, string>> = Object.freeze({ claude: 'claude', codex: 'codex login' });

export interface LoginTerminalDeps {
  readonly platform: NodeJS.Platform;
  readonly spawn: (command: string, args: readonly string[], options: SpawnOptions) => { unref(): void; on(event: 'error', fn: () => void): unknown };
  /** Whether a program is on PATH (Linux terminals). */
  readonly has: (program: string) => boolean;
}

const shQuote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;
const appleQuote = (s: string): string => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/**
 * Open a terminal window running the CLI's own login, pointed at the profile folder when there
 * is one. The person signs in there; nothing of it reaches Majarra. Returns a problem or null.
 */
export function openLoginTerminal(engine: string, dir: string | null, deps: LoginTerminalDeps): AccountSignInProblem | null {
  const login = LOGIN_COMMANDS[engine];
  if (login === undefined) return 'not_a_profile';
  const env = dir === null ? null : profileEnv(engine, dir);
  if (dir !== null && env === null) return 'not_a_profile';
  const childEnv = { ...process.env, ...(env ?? {}) };
  const detached: SpawnOptions = { env: childEnv, detached: true, stdio: 'ignore' };
  try {
    if (deps.platform === 'win32') {
      // `start` opens a new console window; the profile folder rides in the environment only.
      const child = deps.spawn('cmd.exe', ['/d', '/c', 'start', '""', 'cmd.exe', '/k', login], { ...detached, windowsVerbatimArguments: true });
      child.on('error', () => undefined);
      child.unref();
      return null;
    }
    const line = env === null ? login : `${Object.entries(env).map(([k, v]) => `${k}=${shQuote(v)}`).join(' ')} ${login}`;
    if (deps.platform === 'darwin') {
      // Terminal.app starts a fresh login shell, so the variable goes in the command it runs.
      const child = deps.spawn('osascript', ['-e', `tell application "Terminal" to do script ${appleQuote(line)}`, '-e', 'tell application "Terminal" to activate'], detached);
      child.on('error', () => undefined);
      child.unref();
      return null;
    }
    const terminals: readonly [string, readonly string[]][] = [
      ['x-terminal-emulator', ['-e', 'sh', '-c', `${login}; exec sh`]],
      ['gnome-terminal', ['--', 'sh', '-c', `${login}; exec sh`]],
      ['konsole', ['-e', 'sh', '-c', `${login}; exec sh`]],
      ['xterm', ['-e', 'sh', '-c', `${login}; exec sh`]],
    ];
    const found = terminals.find(([program]) => deps.has(program));
    if (found === undefined) return 'no_terminal';
    const child = deps.spawn(found[0], found[1], detached);
    child.on('error', () => undefined);
    child.unref();
    return null;
  } catch {
    return 'failed';
  }
}

/** The real terminal deps. */
export function systemLoginDeps(): LoginTerminalDeps {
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
  signIn(accountId: string): { opened: boolean; problem: AccountSignInProblem | null };
  chat(threadId: string): AccountsChatResponse;
  answerSwitch(threadId: string, switchNow: boolean): { switched: boolean };
  openHandover(threadId: string): Promise<{ opened: boolean }>;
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
    signIn: (accountId) => {
      const account = store.get(accountId);
      if (!account) throw new AccountNotFound();
      if (account.kind !== 'claude_plan' && account.kind !== 'codex_plan') return { opened: false, problem: 'not_a_profile' };
      const dir = account.ownProfile ? deps.profileDir(account.id) : null;
      if (dir !== null) ensureProfileDir(dir);
      const problem = deps.openLogin(account.engine, dir);
      // The next run tries the account again; a refused sign-in marks it once more.
      if (problem === null) store.setNeedsSignIn(account.id, false);
      return { opened: problem === null, problem };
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
