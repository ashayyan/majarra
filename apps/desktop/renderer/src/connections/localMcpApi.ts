/**
 * Local (stdio) MCP servers. Every answer is read field by field; calls never throw: the screen
 * gets a value or a code (main's LOCAL_MCP_*, INVALID_PAYLOAD…, or UNAVAILABLE / BAD_RESPONSE
 * here). No call sends or receives a variable's value: values go from the clipboard into the vault
 * in main, and adding takes only the id of the preview the person confirmed.
 */
import {
  LOCAL_ENV_NAME_PATTERN,
  LOCAL_MCP_ID_PATTERN,
  LOCAL_MCP_PROBLEMS,
  LOCAL_MCP_STATUSES,
  type LocalMcpPreview,
  type LocalMcpView,
  type MajarraBridge,
} from '../bridge';
import type { MessageKey } from '../i18n';

export type LocalResult<T> = { ok: true; value: T } | { ok: false; code: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === 'string');

export function readLocalView(raw: unknown): LocalMcpView | null {
  if (!isRecord(raw)) return null;
  const { id, name, command, args, cwd, envNames, commandLine, enabled, status, problem, toolCount, addedAt } = raw;
  if (typeof id !== 'string' || !LOCAL_MCP_ID_PATTERN.test(id)) return null;
  if (typeof name !== 'string' || typeof command !== 'string' || typeof commandLine !== 'string' || typeof addedAt !== 'string') return null;
  if (!isStrings(args) || (cwd !== null && typeof cwd !== 'string') || typeof enabled !== 'boolean') return null;
  if (!oneOf(LOCAL_MCP_STATUSES, status) || (problem !== null && !oneOf(LOCAL_MCP_PROBLEMS, problem))) return null;
  if (toolCount !== null && (typeof toolCount !== 'number' || !Number.isInteger(toolCount) || toolCount < 0)) return null;
  if (!Array.isArray(envNames)) return null;
  const vars: { name: string; saved: boolean }[] = [];
  for (const e of envNames) {
    if (!isRecord(e) || typeof e.name !== 'string' || !LOCAL_ENV_NAME_PATTERN.test(e.name) || typeof e.saved !== 'boolean') return null;
    vars.push({ name: e.name, saved: e.saved });
  }
  return { id, name, command, args: [...args], cwd, envNames: vars, commandLine, enabled, status, problem, toolCount, addedAt };
}

export function readPreview(raw: unknown): LocalMcpPreview | null {
  if (!isRecord(raw)) return null;
  const { confirmId, name, commandLine, folder, envNames } = raw;
  if (typeof confirmId !== 'string' || typeof name !== 'string' || typeof commandLine !== 'string' || typeof folder !== 'string') return null;
  if (!isStrings(envNames)) return null;
  return { confirmId, name, commandLine, folder, envNames: [...envNames] };
}

/** One argument per line; spaces at a line's ends and blank lines left out. */
export function readArgs(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/** Variable names, separated by spaces or commas. */
export function readEnvNames(text: string): string[] {
  return text.split(/[\s,]+/).filter((n) => n.length > 0);
}

async function call<T>(run: () => Promise<unknown>, read: (data: unknown) => T | null): Promise<LocalResult<T>> {
  let answer: unknown;
  try {
    answer = await run();
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(answer) || typeof answer.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!answer.ok) {
    const code = isRecord(answer.error) && typeof answer.error.code === 'string' ? answer.error.code : 'BAD_RESPONSE';
    return { ok: false, code };
  }
  const value = read(answer.data);
  return value === null ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, value };
}

const readList = (data: unknown): LocalMcpView[] | null => {
  if (!isRecord(data) || !Array.isArray(data.servers)) return null;
  const out: LocalMcpView[] = [];
  for (const s of data.servers) {
    const v = readLocalView(s);
    if (v === null) return null;
    out.push(v);
  }
  return out;
};

export const listLocal = (bridge: MajarraBridge) => call(() => bridge.invoke('localMcp.list', {}), readList);

export const previewLocal = (bridge: MajarraBridge, input: { name: string; command: string; args: string[]; envNames: string[]; cwd: string | null }) =>
  call(() => bridge.invoke('localMcp.preview', input), readPreview);

export const addLocal = (bridge: MajarraBridge, confirmId: string) => call(() => bridge.invoke('localMcp.add', { confirmId }), readLocalView);

export const setLocalEnabled = (bridge: MajarraBridge, id: string, enabled: boolean) =>
  call(() => bridge.invoke('localMcp.setEnabled', { id, enabled }), readLocalView);

export const removeLocal = (bridge: MajarraBridge, id: string) =>
  call(
    () => bridge.invoke('localMcp.remove', { id }),
    (data) => (isRecord(data) && typeof data.removed === 'boolean' ? { removed: data.removed } : null),
  );

export const pasteLocalValue = (bridge: MajarraBridge, id: string, name: string) =>
  call(() => bridge.invoke('localMcp.pasteEnv', { id, name }), readLocalView);

export const checkLocal = (bridge: MajarraBridge, id: string) => call(() => bridge.invoke('localMcp.check', { id }), readLocalView);

const ERROR_WORDS: Record<string, MessageKey> = {
  LOCAL_MCP_COMMAND: 'localErrCommand',
  LOCAL_MCP_CWD: 'localErrCwd',
  LOCAL_MCP_ENV_NAME: 'localErrEnvName',
  LOCAL_MCP_SECRET_IN_ARGS: 'localErrSecret',
  SECRET_IN_TEXT: 'keyOutToSave',
  LOCAL_MCP_CONFIRM_EXPIRED: 'localErrExpired',
  LOCAL_MCP_TOO_MANY: 'localErrTooMany',
  LOCAL_MCP_CLIPBOARD_EMPTY: 'localErrClipboard',
  LOCAL_MCP_VALUE_SHAPE: 'localErrValue',
  LOCAL_MCP_NOT_FOUND: 'localErrGone',
  LOCAL_MCP_VAULT_CLOSED: 'localErrNoVault',
  SECRET_STORE_UNAVAILABLE: 'localErrNoVault',
};

export function localErrorKey(code: string): MessageKey {
  return ERROR_WORDS[code] ?? 'connErrOther';
}
