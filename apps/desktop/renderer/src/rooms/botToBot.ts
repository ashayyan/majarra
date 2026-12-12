/**
 * Whether bots may bring each other in by @mention (P12-H5), over the bridge. Checked and never
 * throws, like askbar/api.ts.
 */
import type { MajarraBridge } from '../bridge';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

export type BotToBotResult = { ok: true; on: boolean } | { ok: false; code: string };

/** One settings.getBotToBot / settings.setBotToBot answer: exactly { on }. */
export function readBotToBot(raw: unknown): boolean | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 1 || typeof raw.on !== 'boolean') return null;
  return raw.on;
}

async function answer(run: () => Promise<unknown>): Promise<BotToBotResult> {
  let reply: unknown;
  try {
    reply = await run();
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(reply) || typeof reply.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!reply.ok) {
    const code = isRecord(reply.error) && typeof reply.error.code === 'string' ? reply.error.code : 'BAD_RESPONSE';
    return { ok: false, code };
  }
  const on = readBotToBot(reply.data);
  return on === null ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, on };
}

export function getBotToBot(bridge: MajarraBridge): Promise<BotToBotResult> {
  if (!bridge.channels.includes('settings.getBotToBot')) return Promise.resolve({ ok: false, code: 'NOT_IMPLEMENTED' });
  return answer(() => bridge.invoke('settings.getBotToBot', {}));
}

export function setBotToBot(bridge: MajarraBridge, on: boolean): Promise<BotToBotResult> {
  return answer(() => bridge.invoke('settings.setBotToBot', { on }));
}
