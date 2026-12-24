import { homedir, tmpdir } from 'node:os';
import type { YesRules } from '@majarra/shared';
import { actionClassFor, godScan, type ApprovalCall } from './approval-policy.js';
import { connectorTool } from './connector-policy.js';
import { judgeCommand } from './command-judge.js';
import { readerHere } from './god-places.js';

/** Programs and forms that only look, build or test. */
const PLAIN_COMMAND =
  /^\s*((npm|pnpm|yarn|bun)\s+(run\s+)?(test|build|lint|typecheck|check|format)(?![\w:-])|(npx|pnpm exec)\s+(vitest|jest|tsc|eslint|prettier)\b|(vitest|jest|tsc|eslint|pytest|ls|dir|cat|head|tail|wc|grep|rg|get-childitem|get-content)\b|(cargo|go|dotnet)\s+(test|build|check|vet)\b|git\s+(status|diff|log|show|add|commit)\b)/i;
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
  if (!godScan.isShell(call.tool)) return godScan.isWrite(call.tool) && !/delete|move/i.test(call.tool);
  const [folder] = workspaceDirs;
  const command = typeof call.input === 'object' && call.input !== null ? (call.input as Record<string, unknown>)['command'] : undefined;
  if (folder === undefined || typeof command !== 'string' || !PLAIN_COMMAND.test(command) || MORE_THAN_ONE.test(command)) return false;
  const shell = call.tool.toLowerCase() === 'powershell' ? 'powershell' : 'posix';
  const { verdict } = await judgeCommand(command, { kind: 'pc', shell, home: homedir(), folder, temp: [tmpdir()], ownApp: ['majarra', String(process.pid)] }, readerHere);
  return verdict.do === 'go';
}
