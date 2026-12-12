/**
 * Files one bot remembers, over the bridge (P12-M1b). Checked and never throws. Only names cross:
 * main's own dialog picks the files and keeps where they are.
 */
import { BOT_FILE_REFUSALS, BOT_FILES_MAX, type BotFileRefusal, type BotFileView, type BridgeChannel, type BridgeRequests, type MajarraBridge } from '../bridge';

export type BotFilesResult<T> = { ok: true; value: T } | { ok: false; code: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isRefusal = (v: unknown): v is BotFileRefusal => typeof v === 'string' && (BOT_FILE_REFUSALS as readonly string[]).includes(v);
const NAME_MAX = 255;

function readFile(raw: unknown): BotFileView | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 3) return null;
  const { id, name, missing } = raw;
  if (typeof id !== 'string' || id.length === 0 || id.length > 64) return null;
  if (typeof name !== 'string' || name.length === 0 || name.length > NAME_MAX || typeof missing !== 'boolean') return null;
  return { id, name, missing };
}

function readFiles(raw: unknown): BotFileView[] | null {
  if (!Array.isArray(raw) || raw.length > BOT_FILES_MAX) return null;
  const files = raw.map(readFile);
  return files.every((f): f is BotFileView => f !== null) ? files : null;
}

export interface BotFilesView {
  files: BotFileView[];
  refused: { name: string; reason: BotFileRefusal }[];
}

export function readBotFilesAnswer(raw: unknown, botId: string): BotFilesView | null {
  if (!isRecord(raw) || raw.botId !== botId) return null;
  const files = readFiles(raw.files);
  if (files === null) return null;
  const refusedRaw = raw.refused;
  if (refusedRaw === undefined || refusedRaw === null) return { files, refused: [] };
  if (isRefusal(refusedRaw)) return { files, refused: [{ name: '', reason: refusedRaw }] };
  if (!Array.isArray(refusedRaw) || refusedRaw.length > BOT_FILES_MAX * 2) return null;
  const refused: BotFilesView['refused'] = [];
  for (const r of refusedRaw) {
    if (!isRecord(r) || typeof r.name !== 'string' || r.name.length === 0 || r.name.length > NAME_MAX || !isRefusal(r.reason)) return null;
    refused.push({ name: r.name, reason: r.reason });
  }
  return { files, refused };
}

async function call<C extends BridgeChannel>(bridge: MajarraBridge, channel: C, payload: BridgeRequests[C], botId: string): Promise<BotFilesResult<BotFilesView>> {
  if (!bridge.channels.includes(channel)) return { ok: false, code: 'NOT_IMPLEMENTED' };
  let answer: unknown;
  try {
    answer = await bridge.invoke(channel, payload);
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(answer) || typeof answer.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!answer.ok) {
    const code = isRecord(answer.error) && typeof answer.error.code === 'string' ? answer.error.code : 'BAD_RESPONSE';
    return { ok: false, code };
  }
  const value = readBotFilesAnswer(answer.data, botId);
  return value === null ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, value };
}

export const listBotFiles = (bridge: MajarraBridge, botId: string) => call(bridge, 'botFiles.list', { botId }, botId);
export const addBotFiles = (bridge: MajarraBridge, botId: string) => call(bridge, 'botFiles.add', { botId }, botId);
export const repickBotFile = (bridge: MajarraBridge, botId: string, id: string) => call(bridge, 'botFiles.repick', { botId, id }, botId);
export const removeBotFile = (bridge: MajarraBridge, botId: string, id: string) => call(bridge, 'botFiles.remove', { botId, id }, botId);
