import type { AcpCommand } from './spawn-spec.js';

/**
 * Known Agent Client Protocol agents (P3-B8, D24, D26). One AcpEngine drives any of them; this
 * list only says how to start each one and where its docs and terms are.
 *
 * Source: the official ACP registry (github.com/agentclientprotocol/registry, `<id>/agent.json`,
 * read 2026-12-11) for every launch command, argument and npx package version below, npm for the
 * installed bin names, and docs/research/engines-2026-12.md (A.2, A.4) for the vendors' own ACP
 * docs and the policy rows. What none of them states is marked unverified in a comment.
 * Codex is not here: it is driven natively through `codex app-server` (P3-B1), not ACP.
 * Order follows research A.4: Copilot first (clearest terms), then Google, then the rest.
 *
 * Rules:
 * - `termsChecked` stays false until a terms row in docs/RESEARCH.md says the vendor lets a
 *   third-party app drive it (D24); flip it in the same change that adds that row. Checked so
 *   far: GitHub Copilot CLI (2026-12-11), OpenCode (2026-12-12), Google Antigravity, Grok Build and
 *   Cursor (2026-12-19, RESEARCH 1.4d, chat only).
 * - Nothing is enabled by default.
 * - Sign-in stays inside each agent (AC5): Majarra never reads, stores or passes vendor tokens.
 *   It can only trigger an auth method the agent itself advertises (`AcpEngine.authenticate`).
 */

export type AcpPlatform = 'win32' | 'darwin' | 'linux';

export interface AcpLaunch extends AcpCommand {
  /** `installed`: the CLI on PATH; `npx`: fetched and run by npx at the registry's pinned version. */
  readonly via: 'installed' | 'npx';
}

export interface AcpAgentSpec {
  readonly id: string;
  readonly displayName: string;
  readonly vendor: string;
  readonly docsUrl: string;
  /** The vendor's licence or terms page (the registry's `license_url`). */
  readonly termsUrl: string;
  /** Launch candidates per OS, tried in order: the installed CLI first, then an npx fallback. */
  readonly launch: Readonly<Record<AcpPlatform, readonly AcpLaunch[]>>;
  readonly auth: {
    /** How the person signs in, in the agent's own UI. */
    readonly how: string;
    /** False until checked by hand on a real install. */
    readonly verified: boolean;
  };
  /** D24: false until a terms row in docs/RESEARCH.md allows third-party driving. */
  readonly termsChecked: boolean;
  /** ISO date of that terms check; null while unchecked. */
  readonly termsCheckedOn: string | null;
  /**
   * Whether routines and other unattended runs may use this agent (enforced by P3-B9). False for
   * every agent until its terms row says unattended use is allowed.
   */
  readonly allowUnattended: boolean;
  /**
   * Model ids (`*` wildcard) a third-party client may pick on this agent; null = no extra limit
   * (enforced by P3-B9).
   */
  readonly allowedModels: readonly string[] | null;
}

/** Every agent starts here: terms unchecked (D24), no unattended use, no model limit beyond its own. */
const UNCHECKED = { termsChecked: false, termsCheckedOn: null, allowUnattended: false, allowedModels: null } as const;

const AGENT_AUTH =
  "ACP agent auth: the agent advertises its sign-in methods at initialize; Majarra can ask it to run one, and the agent opens the vendor's own sign-in";

/** Launches for a CLI installed globally through npm (a .cmd shim on Windows) plus the registry's npx package. */
function npmCli(bin: string, pkg: string | null, args: readonly string[]): AcpAgentSpec['launch'] {
  const npx = (cmd: string): AcpLaunch[] => (pkg ? [{ command: cmd, args: ['--yes', pkg, ...args], via: 'npx' }] : []);
  return {
    win32: [{ command: `${bin}.cmd`, args, via: 'installed' }, ...npx('npx.cmd')],
    darwin: [{ command: bin, args, via: 'installed' }, ...npx('npx')],
    linux: [{ command: bin, args, via: 'installed' }, ...npx('npx')],
  };
}

/** Launches for a native binary on PATH (`.exe` on Windows); no npx package exists. */
function nativeCli(bin: string, args: readonly string[], winBin = `${bin}.exe`): AcpAgentSpec['launch'] {
  return {
    win32: [{ command: winBin, args, via: 'installed' }],
    darwin: [{ command: bin, args, via: 'installed' }],
    linux: [{ command: bin, args, via: 'installed' }],
  };
}

/** Several native candidates per OS, tried in order. */
function nativeCandidates(...launches: AcpAgentSpec['launch'][]): AcpAgentSpec['launch'] {
  return {
    win32: launches.flatMap((l) => l.win32),
    darwin: launches.flatMap((l) => l.darwin),
    linux: launches.flatMap((l) => l.linux),
  };
}

export const ACP_AGENTS: readonly AcpAgentSpec[] = [
  {
    id: 'github-copilot-cli',
    displayName: 'GitHub Copilot CLI',
    vendor: 'GitHub',
    docsUrl: 'https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server',
    termsUrl: 'https://github.com/github/copilot-cli/blob/main/LICENSE.md',
    // Registry: npx @github/copilot@1.0.124 --acp; npm bin `copilot`. GitHub's docs also show
    // `--stdio` (the default transport) and `--port`; we keep the registry's args.
    // WinGet installs a native copilot.exe; npm a copilot.cmd shim.
    launch: nativeCandidates(npmCli('copilot', '@github/copilot@1.0.124', ['--acp']), {
      win32: [{ command: 'copilot.exe', args: ['--acp'], via: 'installed' }],
      darwin: [],
      linux: [],
    }),
    auth: { how: `${AGENT_AUTH} (GitHub sign-in in the \`copilot\` CLI, the person's Copilot plan)`, verified: false },
    // Terms row: docs/RESEARCH.md "GitHub Copilot CLI" (2026-12-11). GitHub's SDK auth docs name
    // desktop apps where the person signs in with GitHub; automation is described with tokens
    // only, so routines stay off until that is checked.
    termsChecked: true,
    termsCheckedOn: '2026-12-11',
    allowUnattended: false,
    allowedModels: null,
  },
  {
    id: 'gemini',
    displayName: 'Gemini CLI',
    vendor: 'Google',
    docsUrl: 'https://geminicli.com',
    termsUrl: 'https://github.com/google-gemini/gemini-cli/blob/main/LICENSE',
    // Registry: npx @google/gemini-cli@0.73.0 --acp. Older releases used --experimental-acp.
    // Research A.2: API key / Vertex only since 2026-06-18 (plan sign-in moved to Antigravity).
    launch: npmCli('gemini', '@google/gemini-cli@0.73.0', ['--acp']),
    auth: { how: `${AGENT_AUTH} (the person's Gemini API key or Vertex, configured in the \`gemini\` CLI)`, verified: false },
    ...UNCHECKED,
  },
  {
    id: 'antigravity',
    displayName: 'Google Antigravity',
    vendor: 'Google',
    docsUrl: 'https://antigravity.google/docs/cli/acp',
    termsUrl: 'https://antigravity.google/terms',
    // `agy acp` from Google's ACP docs (research A.2); the registry (`antigravity-acp` 1.5.2)
    // ships a standalone `agy_acp_server` binary instead, our second candidate. Unverified: that
    // the registry's Linux `--uid=` argument is needed when started by hand.
    launch: nativeCandidates(nativeCli('agy', ['acp']), nativeCli('agy_acp_server', [])),
    // Google's install page (read 2026-12-19): `agy login` opens the browser sign-in and
    // `agy login --status` exits 0 when signed in, 1 when not; the ACP page: `agy acp` reuses
    // the cached sign-in (or `agy acp --login`).
    auth: { how: `${AGENT_AUTH} (Google sign-in with \`agy login\`)`, verified: false },
    // Terms row: docs/RESEARCH.md 1.4d (2026-12-19). Google's ACP page names "other ACP clients";
    // research A.2 (forum, unverified as current): third-party ACP clients get Gemini models
    // only, and unattended background automation is not allowed. Chat only, Gemini only.
    termsChecked: true,
    termsCheckedOn: '2026-12-19',
    allowUnattended: false,
    allowedModels: ['gemini-*'],
  },
  {
    id: 'grok-build',
    displayName: 'Grok Build',
    vendor: 'xAI',
    docsUrl: 'https://docs.x.ai/build/overview',
    termsUrl: 'https://x.ai/legal/terms-of-service',
    // Registry: npx @xai-official/grok@1.0.111 agent stdio; npm bin `grok`. Unverified: that a
    // global install's `grok agent stdio` behaves like the npx launch.
    launch: npmCli('grok', '@xai-official/grok@1.0.111', ['agent', 'stdio']),
    // xAI's CLI reference (read 2026-12-19): `grok login` signs in (`--device-auth` for remote
    // machines); no status command is documented, so Majarra asks the agent (session/new).
    auth: { how: `${AGENT_AUTH} (xAI account sign-in with \`grok login\`)`, verified: false },
    // Terms row: docs/RESEARCH.md 1.4d (2026-12-19). xAI's overview says Grok Build can be used
    // "through the Agent Client Protocol (ACP) in other apps". No clause on unattended use by a
    // signed-in person was found, so chat only.
    termsChecked: true,
    termsCheckedOn: '2026-12-19',
    allowUnattended: false,
    allowedModels: null,
  },
  {
    id: 'cursor',
    displayName: 'Cursor Agent',
    vendor: 'Cursor',
    docsUrl: 'https://cursor.com/docs/cli/acp',
    termsUrl: 'https://cursor.com/terms-of-service',
    // Research A.2: the CLI is now `agent` (`agent acp`); the registry (2026.12.10) still ships
    // it as `cursor-agent acp` (`cursor-agent.cmd` on Windows). Both, registry name first.
    // Unverified: the Windows file name of the renamed `agent` command.
    launch: nativeCandidates(nativeCli('cursor-agent', ['acp'], 'cursor-agent.cmd'), nativeCli('agent', ['acp'], 'agent.cmd')),
    // Sign-in: `cursor-agent login` (Cursor's forum, 2026-12-19: the short `agent` name can be
    // taken by Grok Build's own `agent`, so the long name is the safe one).
    auth: { how: `${AGENT_AUTH} (Cursor account sign-in, \`cursor-agent login\`; team admins may block it)`, verified: false },
    // Terms row: docs/RESEARCH.md 1.4d (2026-12-19). Cursor documents `agent acp` for ACP
    // editors and its staff say ACP use is billed like normal Cursor use. Chat only.
    termsChecked: true,
    termsCheckedOn: '2026-12-19',
    allowUnattended: false,
    allowedModels: null,
  },
  {
    id: 'devin',
    displayName: 'Devin CLI',
    vendor: 'Cognition',
    docsUrl: 'https://docs.devin.ai/cli',
    termsUrl: 'https://cognition.com/legal/platform-terms-of-service',
    // Registry (3000.17.16): binary `devin acp` (devin.exe on Windows); no npx package.
    launch: nativeCli('devin', ['acp']),
    auth: { how: `${AGENT_AUTH} (\`devin auth login\`)`, verified: false },
    ...UNCHECKED,
  },
  {
    id: 'opencode',
    displayName: 'OpenCode',
    vendor: 'Anomaly',
    // P3-B6: OpenCode's own ACP page (read 2026-12-12) documents `opencode acp` over stdio,
    // newline-delimited JSON-RPC, ACP protocol version 1, no network port; the client sets each
    // session's absolute cwd in session/new. Per-prompt tokens come on the PromptResponse's
    // `usage` (this session only), and `usage_update.cost` is the session's running USD total,
    // so AcpEngine's defaults (per-turn tokens, cost as a per-turn delta) fit it as they are.
    docsUrl: 'https://opencode.ai/docs/acp',
    termsUrl: 'https://github.com/anomalyco/opencode/blob/dev/LICENSE',
    // Registry and docs: binary `opencode acp` (opencode.exe on Windows). The npm package
    // `opencode-ai` lags the registry's version, so there is no npx fallback, and Majarra never
    // installs it: the bot engine is offered only once `opencode` is found on PATH.
    launch: nativeCli('opencode', ['acp']),
    // Docs: OpenCode uses the provider credentials it already has (`opencode auth login`); its one
    // ACP auth method, `opencode-login`, collects no credentials. Unverified on a real install.
    auth: { how: `${AGENT_AUTH} (the person signs in to providers with \`opencode auth login\`; Majarra never reads OpenCode's auth files)`, verified: false },
    // Terms row: docs/RESEARCH.md 1.4 "OpenCode" (2026-12-12). MIT, built to be driven by editors
    // over ACP. Chat only: what it runs on may be the person's ChatGPT or Claude plan sign-in,
    // whose terms (1.1, 1.2) do not cover unattended use, and Majarra cannot see which.
    termsChecked: true,
    termsCheckedOn: '2026-12-12',
    allowUnattended: false,
    allowedModels: null,
  },
  {
    id: 'qwen-code',
    displayName: 'Qwen Code',
    vendor: 'Alibaba Qwen Team',
    docsUrl: 'https://qwenlm.github.io/qwen-code-docs/en/users/overview',
    termsUrl: 'https://github.com/QwenLM/qwen-code/blob/main/LICENSE',
    // Registry: npx @qwen-code/qwen-code@0.29.9 --acp --experimental-skills (we leave skills off).
    launch: npmCli('qwen', '@qwen-code/qwen-code@0.29.9', ['--acp']),
    auth: { how: `${AGENT_AUTH} (Coding Plan or the person's own key, set up in \`qwen\`)`, verified: false },
    ...UNCHECKED,
  },
  {
    id: 'kimi',
    displayName: 'Kimi CLI',
    vendor: 'Moonshot AI',
    docsUrl: 'https://moonshotai.github.io/kimi-cli/',
    termsUrl: 'https://github.com/MoonshotAI/kimi-cli/blob/main/LICENSE',
    // Registry ("Kimi CLI (Legacy)"): binary `kimi acp`; no npx package. Research A.2 names a
    // successor, Kimi Code (`kimi-code` npm); its launch is unverified, so not listed yet.
    launch: nativeCli('kimi', ['acp']),
    auth: { how: `${AGENT_AUTH} (Kimi membership or Moonshot API key, set up in \`kimi\`)`, verified: false },
    ...UNCHECKED,
  },
  {
    id: 'goose',
    displayName: 'goose',
    vendor: 'Block',
    docsUrl: 'https://block.github.io/goose/',
    termsUrl: 'https://github.com/block/goose/blob/main/LICENSE',
    // Registry: binary `goose acp`; no npx package. Windows: the registry's archive keeps it
    // under goose-package\goose.exe; we expect it on PATH.
    launch: nativeCli('goose', ['acp']),
    auth: { how: `${AGENT_AUTH} (provider configured with \`goose configure\`)`, verified: false },
    ...UNCHECKED,
  },
  {
    id: 'claude-agent-acp',
    displayName: 'Claude Code (ACP adapter)',
    vendor: 'Anthropic / Zed Industries / JetBrains',
    docsUrl: 'https://github.com/agentclientprotocol/claude-agent-acp',
    termsUrl: 'https://github.com/agentclientprotocol/claude-agent-acp/blob/main/LICENSE',
    // Registry id `claude-acp`: npx @agentclientprotocol/claude-agent-acp@0.117.0 (no args).
    // Majarra's first-class path stays ClaudeAdapter; this is a fallback only (research A.4).
    launch: npmCli('claude-agent-acp', '@agentclientprotocol/claude-agent-acp@0.117.0', []),
    auth: { how: `${AGENT_AUTH} (the person's Claude Code sign-in)`, verified: false },
    ...UNCHECKED,
  },
];

export function findAcpAgent(id: string, agents: readonly AcpAgentSpec[] = ACP_AGENTS): AcpAgentSpec | undefined {
  return agents.find((a) => a.id === id);
}

export function acpLaunchCandidates(agent: AcpAgentSpec, platform: AcpPlatform): readonly AcpLaunch[] {
  return agent.launch[platform];
}

export type AcpAgentNotAllowedCode = 'UNKNOWN_AGENT' | 'TERMS_NOT_CHECKED' | 'NOT_ENABLED';

export class AcpAgentNotAllowedError extends Error {
  override readonly name = 'AcpAgentNotAllowedError';
  constructor(
    readonly code: AcpAgentNotAllowedCode,
    readonly agentId: string,
  ) {
    super(`ACP agent ${agentId}: ${code}`);
  }
}

/**
 * Which ACP agents the person turned on. Enabling one whose terms are not checked throws
 * (D24); a launch command is handed out only for an enabled agent, so no code path can start an
 * agent that was never cleared.
 */
export class AcpAgentRegistry {
  readonly #agents: readonly AcpAgentSpec[];
  readonly #enabled = new Set<string>();

  constructor(agents: readonly AcpAgentSpec[] = ACP_AGENTS) {
    this.#agents = agents;
  }

  list(): readonly AcpAgentSpec[] {
    return this.#agents;
  }

  enable(id: string): void {
    const agent = findAcpAgent(id, this.#agents);
    if (!agent) throw new AcpAgentNotAllowedError('UNKNOWN_AGENT', id);
    if (!agent.termsChecked) throw new AcpAgentNotAllowedError('TERMS_NOT_CHECKED', id);
    this.#enabled.add(id);
  }

  disable(id: string): void {
    this.#enabled.delete(id);
  }

  isEnabled(id: string): boolean {
    const agent = findAcpAgent(id, this.#agents);
    return agent !== undefined && agent.termsChecked && this.#enabled.has(id);
  }

  enabledIds(): string[] {
    return this.#agents.filter((a) => this.isEnabled(a.id)).map((a) => a.id);
  }

  /** Launch candidates for an enabled agent; throws for any other. */
  launchFor(id: string, platform: AcpPlatform): readonly AcpLaunch[] {
    const agent = findAcpAgent(id, this.#agents);
    if (!agent) throw new AcpAgentNotAllowedError('UNKNOWN_AGENT', id);
    if (!agent.termsChecked) throw new AcpAgentNotAllowedError('TERMS_NOT_CHECKED', id);
    if (!this.#enabled.has(id)) throw new AcpAgentNotAllowedError('NOT_ENABLED', id);
    return acpLaunchCandidates(agent, platform);
  }
}
