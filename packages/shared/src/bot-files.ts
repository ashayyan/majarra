import { z } from 'zod';
import { ATTACH_NAME_MAX } from './attachments.js';

/**
 * P12-M1b: files the person names for a bot to remember. Only a reference is kept, in main: the
 * file's place on disk, which never crosses IPC. The bot reads the file again each time a new
 * chat with it starts, as outside text, and no text is ever kept. A file moved or gone since is
 * shown as missing and asked for again.
 */

/** Files one bot remembers at most. */
export const BOT_FILES_MAX = 10;

const botId = z.uuid();
const fileId = z.uuid();

export const botFileSchema = z.strictObject({
  id: fileId,
  name: z.string().min(1).max(ATTACH_NAME_MAX),
  /** True when the file is no longer where it was picked: the person picks it again. */
  missing: z.boolean(),
});
export type BotFileView = z.infer<typeof botFileSchema>;

export const BOT_FILE_REFUSALS = ['full', 'duplicate', 'too_large', 'not_text', 'unreadable'] as const;
export type BotFileRefusalReason = (typeof BOT_FILE_REFUSALS)[number];

const botFilesListSchema = z.strictObject({ botId, files: z.array(botFileSchema).max(BOT_FILES_MAX) });

export const botFileRequestSchemas = {
  // The files one bot remembers, by name only.
  'botFiles.list': z.strictObject({ botId }),
  // Main's own open dialog: the person picks files for the bot. The renderer names no path.
  'botFiles.add': z.strictObject({ botId }),
  // Pick a missing file again, in main's own dialog.
  'botFiles.repick': z.strictObject({ botId, id: fileId }),
  // Forget one file. The file itself is not touched.
  'botFiles.remove': z.strictObject({ botId, id: fileId }),
} as const;

export const botFileResponseSchemas = {
  'botFiles.list': botFilesListSchema,
  'botFiles.add': z.strictObject({
    botId,
    files: z.array(botFileSchema).max(BOT_FILES_MAX),
    refused: z
      .array(z.strictObject({ name: z.string().min(1).max(ATTACH_NAME_MAX), reason: z.enum(BOT_FILE_REFUSALS) }))
      .max(BOT_FILES_MAX * 2),
  }),
  'botFiles.repick': z.strictObject({
    botId,
    files: z.array(botFileSchema).max(BOT_FILES_MAX),
    refused: z.enum(BOT_FILE_REFUSALS).nullable(),
  }),
  'botFiles.remove': botFilesListSchema,
} as const;

export type BotFileChannel = keyof typeof botFileRequestSchemas;
export type BotFilesListResponse = z.output<(typeof botFileResponseSchemas)['botFiles.list']>;
export type BotFilesAddResponse = z.output<(typeof botFileResponseSchemas)['botFiles.add']>;
export type BotFilesRepickResponse = z.output<(typeof botFileResponseSchemas)['botFiles.repick']>;
