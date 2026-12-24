import { isWorkingName } from '../coding/command-env.js';

/**
 * The environment a vendor's own tool starts with (Claude Code, Codex, an ACP agent). Its commands
 * inherit it, and what they print goes to that vendor, so nothing else the person keeps in their
 * environment may be in it: only the names every program needs (command-env.ts), what the tool
 * needs to open the person's browser, and the settings the vendor documents for its own tool. The
 * last may hold that vendor's own key, for a person who signs in to the tool that way; Majarra does
 * not look at it. A proxy passes as it is written, since the tool itself has to get through it.
 */

const OPENS_A_BROWSER: ReadonlySet<string> = new Set(['BROWSER', 'TERM', 'XDG_CURRENT_DESKTOP', 'XDG_SESSION_TYPE', 'DESKTOP_SESSION']);

/** Bot engine id to the names its tool reads, by what they start with and a few in full. */
const OWN_NAMES: Readonly<Record<string, RegExp>> = Object.freeze({
  // Bedrock and Vertex are signed in to by a profile or a file, named here; loose AWS keys stay out.
  claude:
    /^(ANTHROPIC_|CLAUDE_)|^(DISABLE_(AUTOUPDATER|TELEMETRY|ERROR_REPORTING)|AWS_(PROFILE|REGION|DEFAULT_REGION|CONFIG_FILE|SHARED_CREDENTIALS_FILE)|CLOUD_ML_REGION|GOOGLE_CLOUD_PROJECT|GOOGLE_APPLICATION_CREDENTIALS)$/,
  codex: /^(CODEX|OPENAI)_/,
  copilot: /^COPILOT_|^GH_HOST$/,
  opencode: /^OPENCODE_/,
  antigravity: /^ANTIGRAVITY_/,
  grok: /^(GROK|XAI)_/,
  cursor: /^CURSOR_/,
});

/** Majarra's environment cut down to what this engine's tool may have. An unknown engine gets no names of its own. */
export function engineEnv(engine: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): NodeJS.ProcessEnv {
  const own = Object.hasOwn(OWN_NAMES, engine) ? OWN_NAMES[engine] : undefined;
  const passes = (name: string): boolean => isWorkingName(name, platform) || OPENS_A_BROWSER.has(name) || own?.test(name) === true;
  return Object.fromEntries(Object.entries(env).filter(([name, value]) => value !== undefined && passes(name)));
}
