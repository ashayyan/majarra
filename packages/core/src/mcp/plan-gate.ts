import type { EngineAccess } from '../engines/types.js';
import type { BridgeTools } from './mcp-bridge.js';

export interface PlanGateOptions {
  /** What this chat's turn may touch now. Undefined: as the bot's level says. */
  readonly accessOf: (threadId: string) => EngineAccess | undefined;
  /** True for a tool, by its name on the bridge, that surely only reads. */
  readonly readOnly: (tool: string) => boolean;
}

/**
 * The bridge's tools as a chat may use them while it plans ('read': only the ones that surely
 * read) or answers a side question ('none'). An engine that asks for a tool it was not shown is
 * told no, so the gate holds whatever the engine does. When it cannot be told what the chat may
 * touch, it may touch nothing.
 */
export function withPlanGate(tools: BridgeTools, options: PlanGateOptions): BridgeTools {
  const open = (name: string, threadId: string | undefined): boolean => {
    if (threadId === undefined) return true;
    try {
      const access = options.accessOf(threadId);
      return access === undefined || (access === 'read' && options.readOnly(name));
    } catch {
      return false;
    }
  };
  return {
    async list(context) {
      return (await tools.list(context)).filter((tool) => open(tool.name, context?.threadId));
    },
    async call(name, args, signal, context) {
      if (!open(name, context?.threadId)) return { text: 'This chat is only making a plan now, so this tool is off. Put the step in the plan instead.', isError: true };
      return tools.call(name, args, signal, context);
    },
  };
}
