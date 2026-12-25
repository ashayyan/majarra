import { INSTALL_TOOL_IDS, type InstallToolId } from '@majarra/shared';

/**
 * The vendors' own lines for installing and updating their tools on Windows. After the person has
 * read a line and pressed Install, main runs it in a terminal window they can see. Majarra
 * downloads no tool itself, and installing one signs nobody in and changes no terms row.
 *
 * Each line was read where its row says. A row with no `checkedOn` was not, so it offers the page
 * only. Lines keep clear of what cmd reads as more than text.
 */
export interface InstallCommand {
  readonly win32: string | null;
  readonly update: string | null;
  /** What must be on the PC first. */
  readonly needs: 'node' | 'winget' | null;
  readonly page: string;
  readonly checkedOn: string | null;
}

const PAGE_ONLY = { win32: null, update: null, needs: null, checkedOn: null } as const;

export const INSTALL_COMMANDS: Readonly<Record<InstallToolId, InstallCommand>> = Object.freeze({
  // The setup page itself.
  claude: { win32: 'irm https://claude.ai/install.ps1 | iex', update: 'claude update', needs: null, page: 'https://code.claude.com/docs/en/setup', checkedOn: '2026-12-24' },
  // README of openai/codex. Its PowerShell line needs double quotes, so this is its npm line.
  codex: { win32: 'npm install -g @openai/codex', update: 'npm install -g @openai/codex', needs: 'node', page: 'https://github.com/openai/codex', checkedOn: '2026-12-24' },
  // README of github/copilot-cli, and the command reference in github/docs for the update.
  copilot: { win32: 'winget install GitHub.Copilot', update: 'copilot update', needs: 'winget', page: 'https://github.com/github/copilot-cli', checkedOn: '2026-12-24' },
  cursor: { ...PAGE_ONLY, page: 'https://cursor.com/cli' },
  // README of google-antigravity/antigravity-cli, and its change log for the update.
  antigravity: { win32: 'irm https://antigravity.google/cli/install.ps1 | iex', update: 'agy update', needs: null, page: 'https://github.com/google-antigravity/antigravity-cli', checkedOn: '2026-12-24' },
  // README and user guide of xai-org/grok-build.
  grok: { win32: 'irm https://x.ai/cli/install.ps1 | iex', update: 'grok update', needs: null, page: 'https://github.com/xai-org/grok-build', checkedOn: '2026-12-24' },
  opencode: { ...PAGE_ONLY, page: 'https://opencode.ai/docs' },
  devin: { ...PAGE_ONLY, page: 'https://docs.devin.ai/cli' },
});

const rowOf = (id: string): InstallCommand | null => {
  const known = INSTALL_TOOL_IDS.find((t) => t === id);
  return known === undefined ? null : INSTALL_COMMANDS[known];
};

/** What a window may show for a tool: lines only for a checked row. Null for an unknown tool. */
export function installLines(id: string): { line: string | null; updateLine: string | null; needs: InstallCommand['needs']; page: string } | null {
  const row = rowOf(id);
  if (row === null) return null;
  return row.checkedOn === null ? { line: null, updateLine: null, needs: null, page: row.page } : { line: row.win32, updateLine: row.update, needs: row.needs, page: row.page };
}

/** The table's own line, when it is exactly the one the person was shown; else null. */
export function sameInstallLine(id: string, action: 'install' | 'update', shown: string): string | null {
  const lines = installLines(id);
  const line = (action === 'install' ? lines?.line : lines?.updateLine) ?? null;
  return line === shown ? line : null;
}

/**
 * What reads the line. A script piped into `iex` is PowerShell. Everything else goes to cmd, since
 * PowerShell on a new PC refuses npm's own script.
 */
export function installShell(line: string): 'powershell' | 'cmd' {
  return line.includes('| iex') ? 'powershell' : 'cmd';
}
