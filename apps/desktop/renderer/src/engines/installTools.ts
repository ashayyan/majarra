/** Installing a vendor's tool, over the bridge. Main holds the lines and starts one only when it is the line that was shown. */
import { KIND_ENGINE, SIGN_IN_KINDS } from '../accounts/kinds';
import { addAccount, listAccounts, signInAccount } from '../accounts/api';
import { engineName } from '../bots/engineNames';
import type { BridgeRequests, MajarraBridge } from '../bridge';
import { call } from '../chat/api';

type Start = BridgeRequests['toolInstall.start'];
export type ToolId = Start['id'];
export type ToolAction = Start['action'];

export interface InstallableTool {
  id: string;
  name: string;
  state: 'installed' | 'missing' | 'unknown';
  /** The maker's own lines; null when nobody has checked one, so only the page is offered. */
  line: string | null;
  updateLine: string | null;
  needs: 'node' | 'winget' | null;
  page: string;
}

const PROBLEMS = ['changed', 'not_offered', 'running', 'needs_missing', 'no_terminal', 'failed'] as const;
export type InstallProblem = (typeof PROBLEMS)[number];

const isFields = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

function readTool(tool: unknown): InstallableTool | null {
  if (!isFields(tool) || typeof tool.id !== 'string' || typeof tool.name !== 'string' || typeof tool.page !== 'string') return null;
  return {
    id: tool.id,
    name: tool.name,
    state: tool.state === 'installed' || tool.state === 'missing' ? tool.state : 'unknown',
    line: typeof tool.line === 'string' ? tool.line : null,
    updateLine: typeof tool.updateLine === 'string' ? tool.updateLine : null,
    needs: tool.needs === 'node' || tool.needs === 'winget' ? tool.needs : null,
    page: tool.page,
  };
}

/** Every tool as main knows it now; none when they could not be read. */
export async function listTools(bridge: MajarraBridge): Promise<InstallableTool[]> {
  const answer = await call(() => bridge.invoke('toolInstall.list', {}));
  const tools: unknown = answer.ok && isFields(answer.data) ? answer.data.tools : null;
  return Array.isArray(tools) ? tools.map(readTool).filter((t) => t !== null) : [];
}

/** One of them, or null when it could not be read. */
export const findTool = async (bridge: MajarraBridge, id: ToolId): Promise<InstallableTool | null> => (await listTools(bridge)).find((t) => t.id === id) ?? null;

/** Starts the line the person was shown. Null when its window is open. */
export async function startTool(bridge: MajarraBridge, start: Start): Promise<InstallProblem | null> {
  const answer = await call(() => bridge.invoke('toolInstall.start', start));
  const said = answer.ok && isFields(answer.data) ? answer.data : null;
  return said?.ok === true ? null : (PROBLEMS.find((p) => p === said?.problem) ?? 'failed');
}

/** Opens the tool's own sign-in for its subscription, which is added when there is none yet. */
export async function signInToTool(bridge: MajarraBridge, engine: string): Promise<'opened' | 'no_terminal' | 'failed'> {
  const kind = SIGN_IN_KINDS.find((k) => KIND_ENGINE[k] === engine);
  const known = await listAccounts(bridge);
  if (!kind || !known.ok) return 'failed';
  // An account with a profile of its own signs in somewhere else than the tool on this PC.
  let account = known.value.accounts.find((a) => a.kind === kind && !a.ownProfile);
  if (!account) {
    const added = await addAccount(bridge, { kind, engine, label: engineName(engine) });
    if (!added.ok) return 'failed';
    account = added.value;
  }
  const opened = await signInAccount(bridge, account.accountId);
  if (opened.ok && opened.value.opened) return 'opened';
  return opened.ok && opened.value.problem === 'no_terminal' ? 'no_terminal' : 'failed';
}
