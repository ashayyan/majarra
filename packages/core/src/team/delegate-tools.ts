import type { ServedTools } from '../browser/browser-tools.js';
import type { McpToolHints } from '../mcp/client/mcp-client.js';
import type { BridgeCallContext } from '../mcp/mcp-bridge.js';
import {
  DELEGATE_BUDGET_MAX,
  DELEGATE_PARALLEL,
  DELEGATE_PROMPT_MAX,
  DELEGATE_TASKS_MAX,
  DELEGATE_TITLE_MAX,
  DelegateError,
  readBudget,
  readTasks,
  type Delegator,
} from './delegate.js';
import {
  HANDOFF_CONTEXT_MAX,
  HANDOFF_DONE_MAX,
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

const DESCRIPTION =
  `Hand separate parts of your work to helpers that work at the same time (${String(DELEGATE_PARALLEL)} at once, up to ${String(DELEGATE_TASKS_MAX)} parts). ` +
  'Each helper is you in a new chat of its own, with your role, tools and approval rules, and sees only the prompt you give it, so make each prompt complete. ' +
  'Use it only for parts that do not depend on each other. budgetUsd caps what all the helpers spend together; when they reach it the rest are stopped. ' +
  "It returns each part's status, answer and cost when all are finished. Check the answers before you rely on them.";

const INPUT_SCHEMA: Readonly<Record<string, unknown>> = {
  type: 'object',
  properties: {
    tasks: {
      type: 'array',
      minItems: 1,
      maxItems: DELEGATE_TASKS_MAX,
      items: {
        type: 'object',
        properties: {
          title: { type: 'string', minLength: 1, maxLength: DELEGATE_TITLE_MAX },
          prompt: { type: 'string', minLength: 1, maxLength: DELEGATE_PROMPT_MAX },
        },
        required: ['title', 'prompt'],
        additionalProperties: false,
      },
    },
    budgetUsd: { type: 'number', exclusiveMinimum: 0, maximum: DELEGATE_BUDGET_MAX },
  },
  required: ['tasks', 'budgetUsd'],
  additionalProperties: false,
};

const handoffDescription = (names: readonly string[]): string =>
  'Hand a whole task to another bot (P12-H1). It works in a new chat of its own, with its own role and tools, and never with more access than you or it has. ' +
  'It sees only your brief, so make the goal complete and say when the task is done. You do not wait for its answer: tell the person which chat it is in. ' +
  `Bots you can hand to: ${names.length > 0 ? names.join(', ') : 'none yet'}.`;

const HANDOFF_SCHEMA: Readonly<Record<string, unknown>> = {
  type: 'object',
  properties: {
    to: { type: 'string', minLength: 1, maxLength: HANDOFF_NAME_MAX, description: "The other bot's name." },
    title: { type: 'string', minLength: 1, maxLength: HANDOFF_TITLE_MAX, description: 'A name for its new chat.' },
    goal: { type: 'string', minLength: 1, maxLength: HANDOFF_GOAL_MAX },
    doneWhen: { type: 'string', maxLength: HANDOFF_DONE_MAX },
    context: { type: 'string', maxLength: HANDOFF_CONTEXT_MAX, description: 'What it needs to know that is not in the goal.' },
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

  constructor(options: { readonly delegator: Delegator; readonly handoff?: Handoff }) {
    this.#delegator = options.delegator;
    this.#handoff = options.handoff;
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
    if (this.#allowed(context)) tools.push({ name: `${TEAM_TOOL_PREFIX}${DELEGATE}`, description: DESCRIPTION, inputSchema: INPUT_SCHEMA });
    const threadId = context?.threadId;
    if (threadId !== undefined && this.#handoff !== undefined && this.#handoffAllowed(context)) {
      let names: string[];
      try {
        names = this.#handoff.names(threadId);
      } catch {
        names = [];
      }
      tools.push({ name: `${TEAM_TOOL_PREFIX}${HANDOFF}`, description: handoffDescription(names), inputSchema: HANDOFF_SCHEMA });
    }
    return Promise.resolve(tools);
  }

  owns(name: string): boolean {
    return name === `${TEAM_TOOL_PREFIX}${DELEGATE}` || (this.#handoff !== undefined && name === `${TEAM_TOOL_PREFIX}${HANDOFF}`);
  }

  /** For PolicyEngine.connectorHints: our own hints, which Majarra itself vouches for. */
  hints(fullName: string): { readonly hints: McpToolHints; readonly trusted: boolean } | undefined {
    if (fullName === `mcp__majarra__${TEAM_TOOL_PREFIX}${DELEGATE}`) return { hints: HINTS, trusted: true };
    // A handoff starts another bot's work (and its spending), so it is not read-only either.
    if (this.#handoff !== undefined && fullName === `mcp__majarra__${TEAM_TOOL_PREFIX}${HANDOFF}`) return { hints: HINTS, trusted: true };
    return undefined;
  }

  async call(name: string, args: Readonly<Record<string, unknown>>, signal?: AbortSignal, context?: BridgeCallContext): Promise<Result> {
    if (!this.owns(name)) return failed('Majarra has no such team tool.');
    if (signal?.aborted) return failed('The call was cancelled.');
    const threadId = context?.threadId;
    if (name === `${TEAM_TOOL_PREFIX}${HANDOFF}`) return this.#callHandoff(args, threadId);
    if (threadId === undefined) return failed('Delegating works only from a chat.');
    try {
      const tasks = readTasks(args['tasks']);
      const budgetUsd = readBudget(args['budgetUsd']);
      const result = await this.#delegator.run({ threadId, tasks, budgetUsd, ...(signal && { signal }) });
      const body = {
        spentUsd: result.spentUsd,
        budgetUsd: result.budgetUsd,
        parts: result.tasks.map((t) => ({ title: t.title, status: t.status, costUsd: t.costUsd, answer: t.reply })),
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
