import { BOT_PARTITION } from './address-policy.js';

/**
 * Every bot has a browser of its own: its own Electron session partition, kept on disk, so the
 * cookies and sign-ins of one bot never reach another. A chat with no bot uses the shared
 * partition the bots' browser always had (BOT_PARTITION).
 */

/** The prefix of every bot's own partition. */
export const BOT_PARTITION_PREFIX = 'persist:bot-';

/** Bot ids are uuids; nothing else names a partition. */
const BOT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True when this is a bot id a partition can be named after. */
export function isBotIdForPartition(botId: string): boolean {
  return BOT_ID.test(botId);
}

/**
 * The partition of a bot's browser; the shared one for null. Throws for anything that is not a bot
 * id, so a crafted id can never name some other partition.
 */
export function botPartition(botId: string | null): string {
  if (botId === null) return BOT_PARTITION;
  if (!isBotIdForPartition(botId)) throw new Error('Not a bot id.');
  return `${BOT_PARTITION_PREFIX}${botId.toLowerCase()}`;
}

/** True for the shared partition and every bot's own: the ones the bots' strict rules guard. */
export function isBotPartition(partition: string): boolean {
  if (partition === BOT_PARTITION) return true;
  return partition.startsWith(BOT_PARTITION_PREFIX) && isBotIdForPartition(partition.slice(BOT_PARTITION_PREFIX.length));
}
