import type { ServedTools } from '../browser/browser-tools.js';
import type { BridgeCallContext } from '../mcp/mcp-bridge.js';

/**
 * P8-B3, verify before keep (ROADMAP R4 point 3), as a dry run. A proposed skill is checked
 * against the run it was learned from (its tool steps, as `tool_run` keeps them) and the tools
 * its bot has now. It fails, and the proposal is dropped, when:
 *  - a step the run took used a bridge tool (`mcp__majarra__…`: a connected app, the browser,
 *    the PC) that the bot no longer has (`tool_gone`);
 *  - the steps name a bridge tool the bot does not have (`unknown_tool`);
 *  - the steps name a tool the person refused in that run (`refused`);
 *  - there are bridge tools to check and the bot's tools cannot be seen (`tools_unknown`).
 * The engine's own tools (Read, Bash…) are the same for every bot, so only a refusal counts there.
 *
 * Nothing runs: no model, no tool. A full replay (the steps re-run on the cheap engine with the
 * run's tool results stubbed) needs the results, which `tool_run` does not keep, and a model run.
 * A skill never gains access by this: it only decides whether a proposal may be offered.
 */

export const BRIDGE_TOOL_PREFIX = 'mcp__majarra__';

export type RecordedStepStatus = 'pending' | 'approved' | 'denied' | 'done' | 'error';
export interface RecordedStep {
  readonly tool: string;
  readonly status: RecordedStepStatus | string;
}

export type SkillReplayProblem = 'tool_gone' | 'unknown_tool' | 'refused' | 'tools_unknown';
export type SkillReplayResult =
  | { readonly ok: true; readonly steps: number }
  | { readonly ok: false; readonly problem: SkillReplayProblem; readonly tool: string };

const FULL_NAME = /\bmcp__[A-Za-z0-9_-]+__[A-Za-z0-9_-]+/g;
const BACKTICKED = /`([A-Za-z][A-Za-z0-9_-]*)`/g;
const SHORT_BRIDGE = /^[A-Za-z0-9][A-Za-z0-9_-]*__[A-Za-z0-9_-]+$/;

const isBridge = (tool: string): boolean => tool.startsWith('mcp__');

/**
 * The tools a skill's steps name: full MCP names anywhere, a bridge tool's short name in
 * backticks (`notion__search`, as the bridge lists it), or one of `known` (the run's own tools)
 * in backticks. In the order first named, each once.
 */
export function toolsNamedIn(steps: string, known: ReadonlySet<string>): string[] {
  const found: { at: number; name: string }[] = [];
  for (const m of steps.matchAll(FULL_NAME)) found.push({ at: m.index, name: m[0] });
  for (const m of steps.matchAll(BACKTICKED)) {
    const token = m[1] ?? '';
    if (token.startsWith('mcp__')) continue;
    if (known.has(token)) found.push({ at: m.index, name: token });
    else if (SHORT_BRIDGE.test(token)) found.push({ at: m.index, name: `${BRIDGE_TOOL_PREFIX}${token}` });
  }
  const out: string[] = [];
  for (const f of found.sort((a, b) => a.at - b.at)) if (!out.includes(f.name)) out.push(f.name);
  return out;
}

/** Check a proposed skill against its run and the bot's tools now (null: they cannot be seen). */
export function dryRunSkill(input: {
  readonly steps: string;
  readonly recorded: readonly RecordedStep[];
  readonly available: ReadonlySet<string> | null;
}): SkillReplayResult {
  const { recorded, available } = input;
  const ran = recorded.filter((r) => r.status === 'done' || r.status === 'approved');
  const refused = new Set(recorded.filter((r) => r.status === 'denied').map((r) => r.tool));
  const named = toolsNamedIn(input.steps, new Set(recorded.map((r) => r.tool)));
  for (const tool of named) if (refused.has(tool)) return { ok: false, problem: 'refused', tool };
  const has = (tool: string): boolean => available?.has(tool) === true;
  for (const r of ran) {
    if (!isBridge(r.tool) || has(r.tool)) continue;
    return { ok: false, problem: available === null ? 'tools_unknown' : 'tool_gone', tool: r.tool };
  }
  for (const tool of named) {
    if (!isBridge(tool) || has(tool)) continue;
    return { ok: false, problem: available === null ? 'tools_unknown' : 'unknown_tool', tool };
  }
  return { ok: true, steps: ran.length };
}

/** Most chats whose offered tools are remembered at once; the oldest is forgotten first. */
const REMEMBERED_MAX = 200;

export interface ListedTools {
  /** The bridge, listing as before; each chat's list is remembered. */
  readonly tools: ServedTools;
  /** The bridge tools last offered in a chat, by the names a bot calls them; null when unknown. */
  namesFor(threadId: string): ReadonlySet<string> | null;
  /** List a chat's tools again now (before a Keep, after a restart). A failure leaves it unknown. */
  refresh(threadId: string): Promise<void>;
}

/** Remember the tools each chat was offered, so a skill can be checked against them later. */
export function rememberListedTools(rest: ServedTools): ListedTools {
  const byThread = new Map<string, ReadonlySet<string>>();
  const remember = (threadId: string, names: readonly { readonly name: string }[]): void => {
    byThread.delete(threadId);
    byThread.set(threadId, new Set(names.map((t) => `${BRIDGE_TOOL_PREFIX}${t.name}`)));
    if (byThread.size > REMEMBERED_MAX) {
      const oldest = byThread.keys().next().value;
      if (oldest !== undefined) byThread.delete(oldest);
    }
  };
  const tools: ServedTools = {
    async list(context?: BridgeCallContext) {
      const listed = await rest.list(context);
      if (context?.threadId !== undefined) remember(context.threadId, listed);
      return listed;
    },
    call(name, args, signal, context) {
      return rest.call(name, args, signal, context);
    },
  };
  return {
    tools,
    namesFor: (threadId) => byThread.get(threadId) ?? null,
    async refresh(threadId) {
      try {
        await tools.list({ threadId });
      } catch {
        byThread.delete(threadId);
      }
    },
  };
}
