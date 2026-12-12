import { z } from 'zod';

/**
 * P12-O3: files the person attaches to a message. Main opens its own dialog and reads the files;
 * the renderer only ever holds an id and a name, never a path. The text goes to the bot as outside
 * text, quoted and marked as data, so the chat is untrusted from that message on.
 */
export const ATTACH_FILES_MAX = 5;
export const ATTACH_NAME_MAX = 255;
/** Largest file read, in bytes. A larger one is refused before it is read. */
export const ATTACH_FILE_BYTES_MAX = 20 * 1024 * 1024;
/** The most text all of one message's files give the bot, in characters. */
export const ATTACH_TEXT_MAX = 40_000;

export const attachedFileSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().min(1).max(ATTACH_NAME_MAX),
  /** Only the start of the file is read: it is longer than one message may carry. */
  cut: z.literal(true).optional(),
});

export const ATTACH_REFUSALS = ['too_large', 'not_text', 'unreadable'] as const;

export const attachRefusalSchema = z.strictObject({
  name: z.string().min(1).max(ATTACH_NAME_MAX),
  reason: z.enum(ATTACH_REFUSALS),
});

/** The ids a message carries, from attach.pick. */
export const attachmentIdsSchema = z.array(z.uuid()).min(1).max(ATTACH_FILES_MAX);

export const attachmentRequestSchemas = {
  // Main's own open dialog; nothing is sent until the person sends the message.
  'attach.pick': z.strictObject({}),
} as const;

export const attachmentResponseSchemas = {
  'attach.pick': z.strictObject({
    files: z.array(attachedFileSchema).max(ATTACH_FILES_MAX),
    refused: z.array(attachRefusalSchema).max(ATTACH_FILES_MAX),
  }),
} as const;

export type AttachmentChannel = keyof typeof attachmentRequestSchemas;
export const ATTACHMENT_CHANNELS: readonly AttachmentChannel[] = Object.freeze(
  Object.keys(attachmentRequestSchemas) as AttachmentChannel[],
);

export type AttachedFile = z.output<typeof attachedFileSchema>;
export type AttachRefusal = z.output<typeof attachRefusalSchema>;
export type AttachPickResponse = z.output<(typeof attachmentResponseSchemas)['attach.pick']>;
