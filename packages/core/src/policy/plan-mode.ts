import type { McpToolHints } from '../mcp/client/mcp-client.js';
import { classifyConnectorTool, connectorTool } from './connector-policy.js';
import { classifyTool } from './approval-policy.js';

/** A tool's hints, and whether the server that gave them is believed. */
export interface KnownHints {
  readonly hints: McpToolHints;
  readonly trusted: boolean;
}

/** Marked read-only for approvals, but a plan leaves the person's notes and screen alone. */
const NOT_IN_A_PLAN = /^mcp__majarra__(memory$|pc_control__)/;

/** The engine's own to-do list and its question to the person: they touch nothing. */
const TOUCHES_NOTHING = /^(TodoWrite|AskUserQuestion)$/;

/**
 * True for a tool that only reads, beyond doubt: the engine's own Read, Glob and Grep, or a tool
 * whose name does not say otherwise and whose trusted hint says read-only. A plan may use nothing
 * else.
 */
export function surelyReads(tool: string, known: KnownHints | undefined): boolean {
  const connector = connectorTool(tool);
  if (connector === null) return !tool.startsWith('mcp__') && (classifyTool(tool) === 'low' || TOUCHES_NOTHING.test(tool));
  if (NOT_IN_A_PLAN.test(tool)) return false;
  return known?.trusted === true && known.hints.readOnly === true && classifyConnectorTool(connector.name, known.hints, true) === 'read';
}
