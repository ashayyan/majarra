import { execFile } from 'node:child_process';
import { lstatSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { installedAcpEngines, installLines, installShell, resolveCliCommand, sameInstallLine, searchDirs, type ResolveClaudeDeps } from '@majarra/core';
import { INSTALL_TOOL_IDS, type InstallToolId, type IpcRequest, type ModelToolsResponses } from '@majarra/shared';
import { openTerminalWith, type TerminalDeps } from './accounts.js';

/**
 * Installing or updating a vendor's tool after the person pressed the button. The line is main's
 * own (core's INSTALL_COMMANDS) and runs in a terminal window the person sees and closes. The
 * window sends back the line it showed, only to be compared. Nobody is signed in by it.
 */

const NAMES: Readonly<Record<InstallToolId, string>> = {
  claude: 'Claude Code',
  codex: 'Codex',
  copilot: 'GitHub Copilot',
  cursor: 'Cursor',
  antigravity: 'Google Antigravity',
  grok: 'Grok Build',
  opencode: 'OpenCode',
  devin: 'Devin',
};

const PATH_KEYS = ['HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment', 'HKCU\\Environment'];

const reg = (args: readonly string[]): Promise<string> =>
  new Promise((resolve, reject) => {
    execFile('reg.exe', [...args], { windowsHide: true, timeout: 5_000 }, (error, out) => (error ? reject(error) : resolve(out)));
  });

/** The Path new programs get, the machine's and then the person's own, as Windows keeps it now. */
export async function readWindowsPath(query: (args: readonly string[]) => Promise<string> = reg): Promise<string> {
  const read = await Promise.all(PATH_KEYS.map((key) => query(['query', key, '/v', 'Path']).catch(() => '')));
  return read.map((text) => /^\s+Path\s+REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/im.exec(text)?.[1] ?? '').filter((dirs) => dirs !== '').join(';');
}

export interface ToolInstallDeps {
  readonly db: DatabaseSync;
  /** This process's own variables: a folder an installer put on the Path is added here. */
  readonly env: Record<string, string | undefined>;
  readonly terminal: TerminalDeps;
  readonly resolveDeps: () => ResolveClaudeDeps;
  /** Whether a file is there, even one that cannot be opened: winget is only an alias. */
  readonly exists?: (file: string) => boolean;
  readonly readPath?: () => Promise<string>;
}

export interface ToolInstallForIpc {
  list(): Promise<ModelToolsResponses['toolInstall.list']>;
  start(ask: IpcRequest<'toolInstall.start'>): Promise<ModelToolsResponses['toolInstall.start']>;
}

const isThere = (file: string): boolean => {
  try {
    lstatSync(file);
    return true;
  } catch {
    return false;
  }
};

export function createToolInstall({ db, env, terminal, resolveDeps, exists = isThere, readPath = readWindowsPath }: ToolInstallDeps): ToolInstallForIpc {
  const windows = terminal.platform === 'win32';

  /** An installer changes the Path for new programs only: this one takes over the folders it does not have. */
  const freshPath = async (): Promise<void> => {
    if (!windows) return;
    const now = await readPath().catch(() => '');
    const own = (env['PATH'] ?? '').split(';').filter((dir) => dir !== '');
    const have = new Set(own.map((dir) => dir.toLowerCase()));
    const value = (name: string): string | undefined => Object.entries(env).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1];
    const added = now
      .split(';')
      .map((dir) => dir.trim().replace(/%([^%]+)%/g, (whole, name: string) => value(name) ?? whole))
      .filter((dir) => path.win32.isAbsolute(dir) && !dir.includes('%') && !have.has(dir.toLowerCase()));
    if (added.length > 0) env['PATH'] = [...own, ...new Set(added)].join(';');
  };

  const isInstalled = (id: InstallToolId): boolean => {
    const files = resolveDeps();
    return id === 'claude' || id === 'codex' || id === 'devin' ? resolveCliCommand(id, files) !== null : installedAcpEngines(files).includes(id);
  };

  return {
    async list() {
      await freshPath();
      return {
        tools: INSTALL_TOOL_IDS.flatMap((id) => {
          const lines = installLines(id);
          if (lines === null) return [];
          const offered = windows ? lines : { ...lines, line: null, updateLine: null, needs: null };
          return [{ id, name: NAMES[id], state: isInstalled(id) ? ('installed' as const) : ('missing' as const), ...offered }];
        }),
      };
    },

    async start({ id, action, line: shown }) {
      const lines = windows ? installLines(id) : null;
      if ((action === 'install' ? lines?.line : lines?.updateLine) == null) return { ok: false, problem: 'not_offered' };
      const line = sameInstallLine(id, action, shown);
      if (line === null) return { ok: false, problem: 'changed' };
      if (db.prepare("SELECT 1 FROM run WHERE status = 'running' AND engine = ?").get(id) !== undefined) return { ok: false, problem: 'running' };
      await freshPath();
      const needs = action === 'install' || lines?.updateLine === lines?.line ? lines?.needs : null;
      if (needs && !searchDirs(resolveDeps()).some((dir) => exists(path.win32.join(dir, `${needs}.exe`)))) return { ok: false, problem: 'needs_missing' };
      const problem = openTerminalWith(line, null, terminal, installShell(line));
      return problem === null ? { ok: true } : { ok: false, problem };
    },
  };
}
