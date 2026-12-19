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

/**
 * What an attached item is. Left out means a file. A folder goes as a listing plus the text of its
 * readable files; a page is a public https address main read; a repo is a local git folder or a
 * GitHub repository (its file list and README); an image is named, with a small thumbnail to show.
 */
export const ATTACH_KINDS = ['file', 'folder', 'page', 'repo', 'image'] as const;
export type AttachKind = (typeof ATTACH_KINDS)[number];

/** Longest thumbnail main sends back, as a data URL. */
export const ATTACH_THUMB_MAX = 96_000;
export const ATTACH_THUMB_PATTERN = /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;

export const attachedFileSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().min(1).max(ATTACH_NAME_MAX),
  /** Only the start of the file is read: it is longer than one message may carry. */
  cut: z.literal(true).optional(),
  kind: z.enum(ATTACH_KINDS).optional(),
  /** An image's thumbnail, made by main; never the image itself. */
  thumb: z.string().max(ATTACH_THUMB_MAX).regex(ATTACH_THUMB_PATTERN).optional(),
  /** A file's or image's size in bytes, for the chip above the message box. */
  size: z.number().int().nonnegative().optional(),
});

/**
 * Why an item was not attached: too_large, not_text (and not an image), unreadable; not_public for
 * an address that is not https on the public internet; unreachable when the page did not answer
 * 200; empty for a folder with nothing in it.
 */
export const ATTACH_REFUSALS = ['too_large', 'not_text', 'unreadable', 'not_public', 'unreachable', 'empty'] as const;

export const attachRefusalSchema = z.strictObject({
  name: z.string().min(1).max(ATTACH_NAME_MAX),
  reason: z.enum(ATTACH_REFUSALS),
});

/** The ids a message carries, from attach.pick. */
export const attachmentIdsSchema = z.array(z.uuid()).min(1).max(ATTACH_FILES_MAX);

/** Longest address the person may attach. */
export const ATTACH_URL_MAX = 2048;
/** Entries one drop may carry (a dropped folder's files count one each). */
export const ATTACH_DROP_ENTRIES_MAX = 500;
/** Longest relative path in a drop. */
export const ATTACH_DROP_PATH_MAX = 1024;
/** Bytes one drop may carry in all; entries past it come with their size only. */
export const ATTACH_DROP_BYTES_MAX = 32 * 1024 * 1024;

const dropPath = z
  .string()
  .min(1)
  .max(ATTACH_DROP_PATH_MAX)
  .refine((p) => !p.startsWith('/') && !p.includes('\\') && !p.split('/').some((part) => part === '' || part === '.' || part === '..'), {
    message: 'a relative path with no empty, . or .. parts',
  });

/**
 * One dropped or pasted item: its path as dropped (a folder's files as `folder/inner/file`), its
 * size, and its bytes when the renderer read them. The renderer only ever holds what the person
 * dropped or pasted; main never reads a path it is given.
 */
export const attachDropEntrySchema = z.strictObject({
  path: dropPath,
  size: z.number().int().nonnegative(),
  bytes: z.custom<Uint8Array>((v) => v instanceof Uint8Array, { message: 'bytes' }).optional(),
});

const pickedSchema = z.strictObject({
  files: z.array(attachedFileSchema).max(ATTACH_FILES_MAX),
  refused: z.array(attachRefusalSchema).max(ATTACH_FILES_MAX),
});

export const attachmentRequestSchemas = {
  // Main's own open dialog, for files or (folder: true) one folder; nothing is sent until the person sends the message.
  'attach.pick': z.strictObject({ folder: z.literal(true).optional() }),
  // A public https page or a GitHub repository, read by main as outside text.
  'attach.url': z.strictObject({ url: z.string().min(1).max(ATTACH_URL_MAX) }),
  // Files, folders or a pasted image the person dropped or pasted on the message box.
  'attach.drop': z.strictObject({ entries: z.array(attachDropEntrySchema).min(1).max(ATTACH_DROP_ENTRIES_MAX) }),
} as const;

export const attachmentResponseSchemas = {
  'attach.pick': pickedSchema,
  'attach.url': pickedSchema,
  'attach.drop': pickedSchema,
} as const;

export type AttachmentChannel = keyof typeof attachmentRequestSchemas;
export const ATTACHMENT_CHANNELS: readonly AttachmentChannel[] = Object.freeze(
  Object.keys(attachmentRequestSchemas) as AttachmentChannel[],
);

export type AttachedFile = z.output<typeof attachedFileSchema>;
export type AttachRefusal = z.output<typeof attachRefusalSchema>;
export type AttachPickResponse = z.output<(typeof attachmentResponseSchemas)['attach.pick']>;
export type AttachDropEntry = z.output<typeof attachDropEntrySchema>;
