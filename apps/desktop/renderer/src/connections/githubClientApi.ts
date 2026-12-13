/**
 * GitHub with the person's own OAuth app over the bridge (P6-B3). Every answer is read field by
 * field; calls never throw: the screen gets a value or a code (main's GITHUB_* and CONNECT_*,
 * NOT_IMPLEMENTED…, or UNAVAILABLE / BAD_RESPONSE here). No call sends or receives a token.
 */
import {
  GITHUB_CLIENT_ID_MAX,
  GITHUB_CLIENT_ID_PATTERN,
  GITHUB_CLIENT_STATUSES,
  GITHUB_PROBLEMS,
  GITHUB_USER_CODE_PATTERN,
  type GithubClientView,
  type MajarraBridge,
} from '../bridge';

export type GithubClientResult = { ok: true; value: GithubClientView } | { ok: false; code: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function readCode(raw: unknown): GithubClientView['code'] | undefined {
  if (raw === null) return null;
  if (!isRecord(raw)) return undefined;
  const { userCode, expiresAt } = raw;
  if (typeof userCode !== 'string' || !GITHUB_USER_CODE_PATTERN.test(userCode)) return undefined;
  if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt) || expiresAt < 0) return undefined;
  return { userCode, expiresAt };
}

export function readGithubClientView(raw: unknown): GithubClientView | null {
  if (!isRecord(raw)) return null;
  const { clientId, status, problem } = raw;
  if (typeof clientId !== 'string' || clientId.length > GITHUB_CLIENT_ID_MAX || (clientId !== '' && !GITHUB_CLIENT_ID_PATTERN.test(clientId))) return null;
  if (typeof status !== 'string' || !(GITHUB_CLIENT_STATUSES as readonly string[]).includes(status)) return null;
  const code = readCode(raw.code);
  if (code === undefined) return null;
  if (problem !== null && (typeof problem !== 'string' || !(GITHUB_PROBLEMS as readonly string[]).includes(problem))) return null;
  return { clientId, status: status as GithubClientView['status'], code, problem: problem as GithubClientView['problem'] };
}

/** A client id as pasted: spaces and line breaks gone. */
export function normalizeGithubClientId(typed: string): string {
  return typed.replace(/\s+/g, '');
}

async function call(run: () => Promise<unknown>): Promise<GithubClientResult> {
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
  const value = readGithubClientView(answer.data);
  return value === null ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, value };
}

export const getGithubClient = (bridge: MajarraBridge) => call(() => bridge.invoke('githubClient.get', {}));
export const setGithubClientId = (bridge: MajarraBridge, clientId: string) => call(() => bridge.invoke('githubClient.setClientId', { clientId }));
export const connectGithub = (bridge: MajarraBridge) => call(() => bridge.invoke('githubClient.connect', {}));
export const cancelGithub = (bridge: MajarraBridge) => call(() => bridge.invoke('githubClient.cancel', {}));
export const revokeGithub = (bridge: MajarraBridge) => call(() => bridge.invoke('githubClient.revoke', {}));
