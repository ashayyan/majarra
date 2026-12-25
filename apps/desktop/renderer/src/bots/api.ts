/**
 * Bots over the bridge (P2-F2, backend P2-B1). Every call is checked and never throws: the editor
 * gets a bot or a code. Codes are main's (BOT_LIMIT, BOT_NAME_TAKEN, NOT_FOUND, INVALID_PAYLOAD, ...)
 * or the renderer's UNAVAILABLE (the call itself failed) and BAD_RESPONSE (an answer of the wrong shape).
 */
import {
  readBot,
  readBotPackPreview,
  readBotSuggestion,
  readBotTemplates,
  readImportedBots,
  readPackText,
  type BotPackPreview,
  type BotTemplate,
  type BotSuggestion,
  type BotSummary,
  type BridgeChannel,
  type BridgeRequests,
  type MajarraBridge,
} from '../bridge';

export type BotResult<T> = { ok: true; value: T } | { ok: false; code: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

async function call<C extends BridgeChannel, T>(
  bridge: MajarraBridge,
  channel: C,
  payload: BridgeRequests[C],
  read: (data: unknown) => T | null,
): Promise<BotResult<T>> {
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
  const value = read(answer.data);
  return value === null ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, value };
}

export const createBot = (bridge: MajarraBridge, input: BridgeRequests['bot.create']) =>
  call(bridge, 'bot.create', input, readBot);

export const updateBot = (bridge: MajarraBridge, patch: BridgeRequests['bot.update']) =>
  call(bridge, 'bot.update', patch, readBot);

/** archived: the bot had chats, so they stay (with their messages) and the bot is kept out of sight. */
export const deleteBot = (bridge: MajarraBridge, botId: string) =>
  call(bridge, 'bot.delete', { botId }, (data) =>
    isRecord(data) && data.deleted === true && typeof data.archived === 'boolean' ? { archived: data.archived } : null,
  );

/** P12-B10: a draft from the person's words, for the editor to fill in. Creates nothing. */
export const draftBotFromWords = (bridge: MajarraBridge, description: string, secretOk = false) =>
  call(bridge, 'bot.draft', { description, ...(secretOk && { secretOk: true as const }) }, readBotSuggestion);

/** P12-B13: the chosen bots as pack text, to copy or save. Main refuses a bot whose text holds a secret. */
export const exportBotPack = (bridge: MajarraBridge, botIds: string[], title: string) =>
  call(bridge, 'bot.packExport', { botIds, title }, readPackText);

/** P12-B13: what importing would do. Creates nothing. */
export const previewBotPack = (bridge: MajarraBridge, text: string) =>
  call(bridge, 'bot.packPreview', { text }, readBotPackPreview);

/** P12-B13: creates the pack's bots, all at Ask every time, or none. */
export const importBotPack = (bridge: MajarraBridge, text: string) =>
  call(bridge, 'bot.packImport', { text }, readImportedBots);

/** P12-B14: the job and industry templates the app ships. */
export const listBotTemplates = (bridge: MajarraBridge) => call(bridge, 'bot.templates', {}, readBotTemplates);

export type { BotSummary, BotSuggestion, BotPackPreview, BotTemplate };
