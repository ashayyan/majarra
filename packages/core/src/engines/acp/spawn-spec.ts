/** How to start one ACP agent process (P3-B8). */
export interface AcpCommand {
  readonly command: string;
  readonly args: readonly string[];
}

export interface SpawnSpec {
  readonly file: string;
  readonly args: readonly string[];
  /** Windows only: pass `args` to cmd.exe exactly as built (our own quoting). */
  readonly windowsVerbatimArguments: boolean;
}

const isShim = (command: string): boolean => /\.(cmd|bat)$/i.test(command);

/** Anything cmd.exe would expand or treat as syntax, even inside quotes, plus control characters. */
// eslint-disable-next-line no-control-regex
const UNSAFE_FOR_CMD = /["%^&|<>!\u0000-\u001f]/;

/**
 * The process to spawn for `launch` (never with `shell: true`). A Windows .cmd/.bat shim (npm
 * puts one for every global CLI, `npx.cmd` included) can only run under cmd.exe, so it goes
 * through `cmd.exe /d /s /c` with each part quoted. Our launch strings come from the agent
 * registry or settings, never from a prompt, but they are still refused when they carry a
 * character cmd.exe would expand (`%VAR%`, `!VAR!`) or treat as syntax (`&|<>^"`).
 */
export function spawnSpecFor(launch: AcpCommand, platform: NodeJS.Platform = process.platform): SpawnSpec {
  if (platform !== 'win32' || !isShim(launch.command)) {
    return { file: launch.command, args: [...launch.args], windowsVerbatimArguments: false };
  }
  for (const part of [launch.command, ...launch.args]) {
    if (UNSAFE_FOR_CMD.test(part)) throw new Error('Unsafe character in an ACP agent shim launch');
  }
  const inner = [launch.command, ...launch.args].map((p) => `"${p}"`).join(' ');
  return { file: 'cmd.exe', args: ['/d', '/s', '/c', `"${inner}"`], windowsVerbatimArguments: true };
}
