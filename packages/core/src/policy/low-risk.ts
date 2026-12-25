import { homedir, tmpdir } from 'node:os';
import type { YesRules } from '@majarra/shared';
import { actionClassFor, godScan, type ApprovalCall } from './approval-policy.js';
import { connectorTool } from './connector-policy.js';
import { judgeCommand } from './command-judge.js';
import { readerHere } from './god-places.js';

/** Programs and forms that only look, build or test. */
const PLAIN_COMMAND =
  /^\s*((npm|pnpm|yarn|bun)\s+(run\s+)?(test|build|lint|typecheck|check|format)(?![\w:-])|(npx|pnpm exec)\s+(vitest|jest|tsc|eslint|prettier)\b|(vitest|jest|tsc|eslint|pytest|ls|dir|cat|head|tail|wc|grep|rg|get-childitem|get-content)\b|(cargo|go|dotnet)\s+(test|build|check|vet)\b|git\s+(status|diff|log|show|add|commit)\b)/i;
/** Programs and forms that only look. */
const LOOKS = /^\s*((ls|pwd|dir|cat|head|tail|wc|grep|rg|get-childitem|get-content)\b|git\s+(status|diff|log|show)\b)/i;
/** The file tools Claude Code and the engines behind an API run without asking, inside the folder. */
const QUIET_READS: ReadonlySet<string> = new Set(['Read', 'Glob', 'Grep']);
const DELETE_OR_MOVE = /delete|move/i;
/** A list of changes (Codex) with a file that is deleted or moved. */
const takesAFileAway = (input: unknown): boolean => {
  const changes = (input as { changes?: unknown } | null)?.changes;
  return Array.isArray(changes) && changes.some((c: unknown) => DELETE_OR_MOVE.test(String((c as { kind?: unknown } | null)?.kind)));
};
/** Anything that joins, redirects or fills in a second command. */
const MORE_THAN_ONE = /[;&|<>`\n\r]|\$[({]/;

/**
 * Whether the auto review may be asked to say yes to this step (the person's Allow low-risk
 * steps). Never a send, a post, a payment, a delete, a password or a kind of step the person wants
 * to be asked about; and never what cannot be told from the call itself.
 */
export async function mayBeLowRisk(call: ApprovalCall, yesRules: YesRules, workspaceDirs: readonly string[]): Promise<boolean> {
  if (call.input === undefined) return false;
  const action = actionClassFor(call, null);
  if (action !== null) return action.cls === 'write' && action.kind === 'write' && yesRules.write !== 'ask';
  // No class for a tool of an app: it reads. One whose name cannot be read is anything.
  if (call.tool.startsWith('mcp__')) return connectorTool(call.tool) !== null;
  if (!godScan.isShell(call.tool)) return godScan.isWrite(call.tool) && !DELETE_OR_MOVE.test(call.tool) && !takesAFileAway(call.input);
  return harmless(call, PLAIN_COMMAND, workspaceDirs);
}

/**
 * Whether the engine would have run this step with no question, had it not been told to send every
 * step for the person's rules. Only for a step that hits no floor. An engine that asks about its
 * own reads meant to ask, and so did a model whose commands are always asked about; a command of
 * Codex asks too, since a yes may let it leave its sandbox.
 */
export async function engineRunsUnasked(call: ApprovalCall, engine: string | null, workspaceDirs: readonly string[]): Promise<boolean> {
  if (call.input === undefined) return false;
  return QUIET_READS.has(call.tool) || (engine === 'claude' && godScan.isShell(call.tool) && (await harmless(call, LOOKS, workspaceDirs)));
}

/** One command of these forms, whose judge finds nothing against it. */
async function harmless(call: ApprovalCall, forms: RegExp, [folder]: readonly string[]): Promise<boolean> {
  const command = typeof call.input === 'object' && call.input !== null ? (call.input as Record<string, unknown>)['command'] : undefined;
  if (folder === undefined || typeof command !== 'string' || !forms.test(command) || MORE_THAN_ONE.test(command)) return false;
  const shell = call.tool.toLowerCase() === 'powershell' ? 'powershell' : 'posix';
  const { verdict } = await judgeCommand(command, { kind: 'pc', shell, home: homedir(), folder, temp: [tmpdir()], ownApp: ['majarra', String(process.pid)] }, readerHere);
  return verdict.do === 'go';
}
