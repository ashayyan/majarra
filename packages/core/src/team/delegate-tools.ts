import type { ServedTools } from '../browser/browser-tools.js';
import type { McpToolHints } from '../mcp/client/mcp-client.js';
import type { BridgeCallContext } from '../mcp/mcp-bridge.js';
import { HELPERS_DEPTH_MAX, type HelperLimits } from '@majarra/shared';
import {
  DELEGATE_BOT_NAME_MAX,
  DELEGATE_BUDGET_MAX,
  DELEGATE_PROMPT_MAX,
  DELEGATE_TITLE_MAX,
  DelegateError,
  readBudget,
  readTasks,
  type Delegator,
} from './delegate.js';
import {
  HANDOFF_CONTEXT_MAX,
  HANDOFF_DONE_MAX,
  HANDOFF_FILE_PATH_MAX,
  HANDOFF_FILES_MAX,
  HANDOFF_GOAL_MAX,
  HANDOFF_NAME_MAX,
  HANDOFF_TITLE_MAX,
  HandoffError,
  readBrief,
  type Handoff,
} from './handoff.js';

/**
 * The `delegate` tool on the MCP bridge (P8-B5). A bot sees it as `mcp__majarra__team__delegate`.
 * The first part has two underscores, which no connected app's part can have.
 *
 * It is listed only on a chat that may delegate (not a room's, not a helper's), and the bridge
 * names that chat from its own token, never from what the call says.
 */

export const TEAM_TOOL_PREFIX = 'team__';
const DELEGATE = 'delegate';
const HANDOFF = 'handoff';
const PASS_BROWSER = 'pass_browser';

/** P12-C3: the one team tool that always waits for the person's yes, at every level and under every rule. */
export const PASS_BROWSER_TOOL = `mcp__majarra__${TEAM_TOOL_PREFIX}${PASS_BROWSER}`;

/** The screen's line (P12-C2), as the team tools use it. */
export interface ScreenPass {
  pass(from: string, to: string): boolean;
}

/**
 * Agents (2026-12-19): the description names this chat's own limits, the bots a part may name,
 * and whether the helpers may split their parts again.
 */
const delegateDescription = (limits: HelperLimits, names: readonly string[], depth: number): string =>
  `Hand separate parts of your work to helpers (sub-agents) that work at the same time: up to ${String(limits.perTask)} parts in one call, ${String(limits.parallel)} at once. ` +
  'Use as many helpers as the work needs, one part each; do small or tightly linked parts yourself. ' +
  'Each helper works in a new chat of its own and sees only the prompt you give it, so make each prompt complete. ' +
  `By default a helper is you, with your role, tools and approval rules. To give a part to another bot, set its "bot" to that bot's name (${names.length > 0 ? names.join(', ') : 'no other bots yet'}); it never gets more access than this chat. ` +
  (depth + 1 < HELPERS_DEPTH_MAX ? 'A helper may split its own part once more. ' : 'Your helpers cannot split their parts again. ') +
  'Use it only for parts that do not depend on each other. ' +
  'budgetUsd is optional: set it when you run on a paid API key, to cap what all the helpers spend together; when they reach it the rest are stopped. ' +
  "It returns each part's status, answer, cost and chat when all are finished. Check the answers before you rely on them.";

const inputSchema = (limits: HelperLimits): Readonly<Record<string, unknown>> => ({
  type: 'object',
  properties: {
    tasks: {
      type: 'array',
      minItems: 1,
      maxItems: limits.perTask,
      items: {
        type: 'object',
        properties: {
          title: { type: 'string', minLength: 1, maxLength: DELEGATE_TITLE_MAX },
          prompt: { type: 'string', minLength: 1, maxLength: DELEGATE_PROMPT_MAX },
          bot: { type: 'string', minLength: 1, maxLength: DELEGATE_BOT_NAME_MAX, description: 'Another bot to do this part, by name. Leave out to do it as yourself.' },
        },
        required: ['title', 'prompt'],
        additionalProperties: false,
      },
    },
    budgetUsd: { type: 'number', exclusiveMinimum: 0, maximum: DELEGATE_BUDGET_MAX },
  },
  required: ['tasks'],
  additionalProperties: false,
});

const handoffDescription = (names: readonly string[]): string =>
  'Hand a whole task to another bot (P12-H1). It works in a new chat of its own, with its own role and tools, and never with more access than you or it has. ' +
  'It sees only your brief, so make the goal complete and say when the task is done. You do not wait for its answer: tell the person which chat it is in. ' +
  `Bots you can hand to: ${names.length > 0 ? names.join(', ') : 'none yet'}. ` +
  'To hand over files you made, list them in files by their path from your workspace folder; the other bot works in the same workspace.';

const PASS_BROWSER_DESCRIPTION =
  "Pass Majarra's browser, with its page and the sites it is signed in to as they are, to a chat you handed a task to (P12-C3). " +
  'The person is always asked first. Use it only when that bot needs the page you are on; finish your own step before you pass it. ' +
  'After it moves, your own browser steps wait their turn like any other chat.';

const PASS_BROWSER_SCHEMA: Readonly<Record<string, unknown>> = {
  type: 'object',
  properties: {
    title: { type: 'string', minLength: 1, maxLength: HANDOFF_TITLE_MAX, description: 'The title you gave that chat when you handed the task on.' },
  },
  required: ['title'],
  additionalProperties: false,
};

const HANDOFF_SCHEMA: Readonly<Record<string, unknown>> = {
  type: 'object',
  properties: {
    to: { type: 'string', minLength: 1, maxLength: HANDOFF_NAME_MAX, description: "The other bot's name." },
    title: { type: 'string', minLength: 1, maxLength: HANDOFF_TITLE_MAX, description: 'A name for its new chat.' },
    goal: { type: 'string', minLength: 1, maxLength: HANDOFF_GOAL_MAX },
    doneWhen: { type: 'string', maxLength: HANDOFF_DONE_MAX },
    context: { type: 'string', maxLength: HANDOFF_CONTEXT_MAX, description: 'What it needs to know that is not in the goal.' },
    files: {
      type: 'array',
      maxItems: HANDOFF_FILES_MAX,
      items: { type: 'string', minLength: 1, maxLength: HANDOFF_FILE_PATH_MAX },
      description: 'Files in your workspace it should use, by their path from the workspace folder.',
    },
  },
  required: ['to', 'title', 'goal'],
  additionalProperties: false,
};

/** It spends money, so it is not read-only: the approval level decides whether it asks first. */
const HINTS: McpToolHints = { readOnly: false };

type Result = { readonly text: string; readonly isError: boolean };
const failed = (text: string): Result => ({ text, isError: true });

export class DelegateTools {
  readonly #delegator: Delegator;

  readonly #handoff: Handoff | undefined;

  readonly #screen: ScreenPass | undefined;

  constructor(options: { readonly delegator: Delegator; readonly handoff?: Handoff; readonly screen?: ScreenPass }) {
    this.#delegator = options.delegator;
    this.#handoff = options.handoff;
    this.#screen = options.screen;
  }

  /** P12-C3: the browser can be passed from this chat: it has a screen line and has handed a task on. */
  #passAllowed(context: BridgeCallContext | undefined): boolean {
    const threadId = context?.threadId;
    if (threadId === undefined || this.#handoff === undefined || this.#screen === undefined) return false;
    try {
      return this.#handoff.hasHandedOn(threadId);
    } catch {
      return false;
    }
  }

  #handoffAllowed(context: BridgeCallContext | undefined): boolean {
    const threadId = context?.threadId;
    if (threadId === undefined || this.#handoff === undefined) return false;
    try {
      return this.#handoff.check(threadId) === null;
    } catch {
      return false;
    }
  }

  #allowed(context: BridgeCallContext | undefined): boolean {
    const threadId = context?.threadId;
    if (threadId === undefined) return false;
    try {
      return this.#delegator.check(threadId) === null;
    } catch {
      return false;
    }
  }

  list(context?: BridgeCallContext): Promise<{ name: string; description: string; inputSchema: Readonly<Record<string, unknown>> }[]> {
    const tools: { name: string; description: string; inputSchema: Readonly<Record<string, unknown>> }[] = [];
    const threadId = context?.threadId;
    if (threadId !== undefined && this.#allowed(context)) {
      let limits: HelperLimits;
      let names: string[];
      let depth: number;
      try {
        limits = this.#delegator.limits(threadId);
        names = this.#delegator.botNames(threadId);
        depth = this.#delegator.depth(threadId);
      } catch {
        limits = { perTask: 1, parallel: 1 };
        names = [];
        depth = HELPERS_DEPTH_MAX;
      }
      tools.push({ name: `${TEAM_TOOL_PREFIX}${DELEGATE}`, description: delegateDescription(limits, names, depth), inputSchema: inputSchema(limits) });
    }
    if (threadId !== undefined && this.#handoff !== undefined && this.#handoffAllowed(context)) {
      let names: string[];
      try {
        names = this.#handoff.names(threadId);
      } catch {
        names = [];
      }
      tools.push({ name: `${TEAM_TOOL_PREFIX}${HANDOFF}`, description: handoffDescription(names), inputSchema: HANDOFF_SCHEMA });
    }
    if (this.#passAllowed(context)) {
      tools.push({ name: `${TEAM_TOOL_PREFIX}${PASS_BROWSER}`, description: PASS_BROWSER_DESCRIPTION, inputSchema: PASS_BROWSER_SCHEMA });
    }
    return Promise.resolve(tools);
  }

  owns(name: string): boolean {
    if (name === `${TEAM_TOOL_PREFIX}${DELEGATE}`) return true;
    if (this.#handoff === undefined) return false;
    return name === `${TEAM_TOOL_PREFIX}${HANDOFF}` || (this.#screen !== undefined && name === `${TEAM_TOOL_PREFIX}${PASS_BROWSER}`);
  }

  /** For PolicyEngine.connectorHints: our own hints, which Majarra itself vouches for. */
  hints(fullName: string): { readonly hints: McpToolHints; readonly trusted: boolean } | undefined {
    if (fullName === `mcp__majarra__${TEAM_TOOL_PREFIX}${DELEGATE}`) return { hints: HINTS, trusted: true };
    // A handoff starts another bot's work (and its spending), so it is not read-only either.
    if (this.#handoff !== undefined && fullName === `mcp__majarra__${TEAM_TOOL_PREFIX}${HANDOFF}`) return { hints: HINTS, trusted: true };
    // Passing the browser hands over signed-in sites: the policy always asks for it (personOnlyTool).
    if (this.#handoff !== undefined && this.#screen !== undefined && fullName === PASS_BROWSER_TOOL) return { hints: HINTS, trusted: true };
    return undefined;
  }

  async call(name: string, args: Readonly<Record<string, unknown>>, signal?: AbortSignal, context?: BridgeCallContext): Promise<Result> {
    if (!this.owns(name)) return failed('Majarra has no such team tool.');
    if (signal?.aborted) return failed('The call was cancelled.');
    const threadId = context?.threadId;
    if (name === `${TEAM_TOOL_PREFIX}${HANDOFF}`) return this.#callHandoff(args, threadId);
    if (name === `${TEAM_TOOL_PREFIX}${PASS_BROWSER}`) return this.#callPassBrowser(args, threadId);
    if (threadId === undefined) return failed('Delegating works only from a chat.');
    try {
      const tasks = readTasks(args['tasks']);
      const budgetUsd = readBudget(args['budgetUsd']);
      const result = await this.#delegator.run({ threadId, tasks, budgetUsd, ...(signal && { signal }) });
      const body = {
        spentUsd: result.spentUsd,
        budgetUsd: result.budgetUsd,
        parts: result.tasks.map((t) => ({ title: t.title, status: t.status, costUsd: t.costUsd, answer: t.reply, chat: t.threadId })),
      };
      return {
        text: `Your helpers' answers, one per part. They are your own work done in other chats; check them before you rely on them.\n\n${JSON.stringify(body, null, 2)}`,
        isError: false,
      };
    } catch (error) {
      if (error instanceof DelegateError) return failed(error.message);
      return failed('The helpers could not be started.');
    }
  }

  #callPassBrowser(args: Readonly<Record<string, unknown>>, threadId: string | undefined): Result {
    return passBrowser(this.#handoff, this.#screen, args, threadId);
  }

  #callHandoff(args: Readonly<Record<string, unknown>>, threadId: string | undefined): Result {
    if (this.#handoff === undefined) return failed('Majarra has no such team tool.');
    if (threadId === undefined) return failed('Handing a task on works only from a chat.');
    try {
      const result = this.#handoff.run({ threadId, brief: readBrief(args) });
      return {
        text: `Handed to ${result.botName}. It is working in a new chat called "${result.title}", which the person can open from the chat list. Tell the person, and do not do this task yourself as well.`,
        isError: false,
      };
    } catch (error) {
      if (error instanceof HandoffError) return failed(error.message);
      return failed('The task could not be handed on.');
    }
  }
}

/** P12-C3 helpers kept outside the class so the class stays readable. */
function passBrowser(
  handoff: Handoff | undefined,
  screen: ScreenPass | undefined,
  args: Readonly<Record<string, unknown>>,
  threadId: string | undefined,
): Result {
  if (handoff === undefined || screen === undefined) return failed('Majarra has no such team tool.');
  if (threadId === undefined) return failed('Passing the browser works only from a chat.');
  const title = args['title'];
  if (typeof title !== 'string' || title.trim().length < 1 || title.length > HANDOFF_TITLE_MAX) {
    return failed('Give the title of a chat you handed a task to.');
  }
  let to: string | null;
  try {
    to = handoff.handedTo(threadId, title);
  } catch {
    return failed('The browser could not be passed.');
  }
  if (to === null) return failed('You did not hand a task to a chat with that title. Use the title you gave it.');
  if (!screen.pass(threadId, to)) {
    return failed('The browser is not yours to pass right now: use it for a step first, and pass it once that step is done.');
  }
  return {
    text: 'The browser, with its page and signed-in sites, is now with that chat. Your own browser steps wait their turn from here. Tell the person.',
    isError: false,
  };
}

/** The team tool beside the ones already served. A failing list below still offers it. */
export function withDelegateTools(rest: ServedTools, team: DelegateTools): ServedTools {
  return {
    async list(context) {
      const own = await team.list(context);
      const theirs = await rest.list(context).catch((): Awaited<ReturnType<ServedTools['list']>> => []);
      return [...own, ...theirs.filter((t) => !team.owns(t.name))];
    },
    call(name, args, signal, context) {
      return team.owns(name) ? team.call(name, args, signal, context) : rest.call(name, args, signal, context);
    },
  };
}
