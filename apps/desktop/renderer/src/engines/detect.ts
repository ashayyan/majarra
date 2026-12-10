/**
 * Local typed stub for engine detection (P1-F4a). The names mirror packages/shared
 * (ENGINE_DETECT_STATES, EngineDetectResult from P1-B1); test/EngineConnect.test.tsx fails if
 * they drift. P1-F4b reads the real answer over IPC in api.ts; stubDetect stays for previews.
 */
export const ENGINE_DETECT_STATES = ['not_installed', 'signed_out', 'ready', 'unsupported_version'] as const;
export type EngineDetectState = (typeof ENGINE_DETECT_STATES)[number];

/** Same shape as the shared schema: a state and an optional version, never a credential. */
export interface EngineDetectResult {
  readonly state: EngineDetectState;
  readonly version?: string;
}

/** What the connect screen needs to send the person to the official install and sign-in. */
export interface EngineInfo {
  readonly id: 'claude' | 'codex';
  /** Product name, shown left to right. */
  readonly name: string;
  /** The vendor's own install page. */
  readonly installUrl: string;
  /** Typed in the person's own terminal; the vendor CLI runs its own sign-in. */
  readonly signInCommand: string;
  readonly updateCommand: string;
}

export const ENGINES: Readonly<Record<EngineInfo['id'], EngineInfo>> = {
  claude: {
    id: 'claude',
    name: 'Claude Code',
    installUrl: 'https://docs.claude.com/en/docs/claude-code/setup',
    signInCommand: 'claude',
    updateCommand: 'claude update',
  },
  codex: {
    id: 'codex',
    name: 'Codex CLI',
    installUrl: 'https://developers.openai.com/codex/cli',
    signInCommand: 'codex login',
    updateCommand: 'npm install -g @openai/codex@latest',
  },
};

/** A canned detect() answer for previews and tests. */
export function stubDetect(state: EngineDetectState, version?: string): EngineDetectResult {
  return version === undefined ? { state } : { state, version };
}
