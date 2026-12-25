import { z } from 'zod';
import { folderPath, folderRootId } from './library.js';
import { sheetBookSchema } from './sheets.js';

/**
 * The chat composer (owner, 2026-12-19): which connected apps a chat may use, a viewer and editor
 * for files the person attached or a bot named, and the sandboxed frame an interactive HTML visual
 * from a bot runs in. Main judges every path and keeps it; the renderer holds a token, never a path.
 */

/** Longest id or name of a connected app or local server. */
export const CHAT_TOOL_ID_MAX = 200;
/** Most apps a chat can switch off at once. */
export const CHAT_TOOLS_MAX = 100;

export const chatToolSchema = z.strictObject({
  id: z.string().min(1).max(CHAT_TOOL_ID_MAX),
  name: z.string().min(1).max(CHAT_TOOL_ID_MAX),
  /** A local MCP server (stdio) rather than a connected app. */
  local: z.boolean(),
  /** False when this chat turned it off. */
  on: z.boolean(),
});
export type ChatToolView = z.output<typeof chatToolSchema>;

const chatToolsSchema = z.strictObject({ tools: z.array(chatToolSchema).max(CHAT_TOOLS_MAX) });
export type ChatToolsResponse = z.output<typeof chatToolsSchema>;

/** Formats the viewer opens. */
export const FILE_VIEW_FORMATS = ['csv', 'tsv', 'text', 'markdown', 'json', 'pdf', 'sheet', 'image'] as const;
export type FileViewFormat = (typeof FILE_VIEW_FORMATS)[number];
/** Largest file the viewer opens, in bytes. */
export const FILE_VIEW_BYTES_MAX = 10 * 1024 * 1024;
/** Most text the editor saves back, in characters. */
export const FILE_VIEW_TEXT_MAX = 5 * 1024 * 1024;
/** Longest path a reply may name for the viewer. Main resolves and judges it. */
export const FILE_VIEW_PATH_MAX = 1024;
/**
 * Why a file did not open or save: gone (main no longer has it), outside (a path outside the
 * chat's own folder), too_large, not_supported (a format the viewer does not open), unreadable,
 * canceled (the person closed main's dialog), changed (the file changed on disk since it opened),
 * unwritable.
 */
export const FILE_VIEW_PROBLEMS = ['gone', 'outside', 'too_large', 'not_supported', 'unreadable', 'canceled', 'changed', 'unwritable', 'locked_file'] as const;
export type FileViewProblem = (typeof FILE_VIEW_PROBLEMS)[number];

export const FILE_VIEW_FRAME_PREFIX = 'app://majarra/frames/';
const FRAME_URL = /^app:\/\/majarra\/frames\/[0-9a-f-]{36}(?:\.pdf|\.png|\.jpg|\.webp)?$/;

export const fileViewSchema = z.strictObject({
  /** The open file's handle for fileView.save. */
  token: z.uuid(),
  name: z.string().min(1).max(255),
  format: z.enum(FILE_VIEW_FORMATS),
  bytes: z.number().int().nonnegative(),
  /** The file's text; for a PDF, the words main could read from it. */
  text: z.string().max(FILE_VIEW_TEXT_MAX),
  /** A PDF only: where Chromium's own viewer shows it. */
  frameUrl: z.string().regex(FRAME_URL).optional(),
  /** False for a PDF; true when main knows where to write (or will ask where, for a dropped file). */
  canSave: z.boolean(),
  /** True when Save will ask main's own save dialog where to write (a dropped or pasted file). */
  savesAs: z.boolean(),
  /** A 'sheet' only: the open book. `text` is then empty and `token` is the book's. */
  book: sheetBookSchema.optional(),
});
export type FileView = z.output<typeof fileViewSchema>;

const fileViewOpenSchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), file: fileViewSchema }),
  z.strictObject({ ok: z.literal(false), problem: z.enum(FILE_VIEW_PROBLEMS) }),
]);
export type FileViewOpenResponse = z.output<typeof fileViewOpenSchema>;

const fileViewSaveSchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), bytes: z.number().int().nonnegative() }),
  z.strictObject({ ok: z.literal(false), problem: z.enum(FILE_VIEW_PROBLEMS) }),
]);
export type FileViewSaveResponse = z.output<typeof fileViewSaveSchema>;

/** Largest HTML a bot's interactive visual may be, in characters. */
export const VIZ_FRAME_HTML_MAX = 512 * 1024;

const vizFrameSchema = z.strictObject({ url: z.string().regex(FRAME_URL) });
export type VizFrameResponse = z.output<typeof vizFrameSchema>;

export const composerRequestSchemas = {
  // The connected apps and local servers, and whether this chat (null: a new one) may use each.
  'chatTools.get': z.strictObject({ threadId: z.uuid().nullable() }),
  // The ids this chat turns off; every other connected app stays on for it.
  'chatTools.set': z.strictObject({ threadId: z.uuid(), off: z.array(z.string().min(1).max(CHAT_TOOL_ID_MAX)).max(CHAT_TOOLS_MAX) }),
  // Open a file in the viewer: one attached to the message, a path a reply named (main judges it
  // against the chat's own folder), or one the person picks in main's own dialog.
  'fileView.open': z.union([
    z.strictObject({ attachmentId: z.uuid() }),
    z.strictObject({ threadId: z.uuid(), path: z.string().min(1).max(FILE_VIEW_PATH_MAX) }),
    z.strictObject({ pick: z.literal(true) }),
    z.strictObject({ libraryId: z.uuid() }),
    z.strictObject({ root: folderRootId, path: folderPath.min(1) }),
  ]),
  // Write the edited text back. The renderer asks the person first; main checks the file again.
  'fileView.save': z.strictObject({ token: z.uuid(), text: z.string().max(FILE_VIEW_TEXT_MAX) }),
  // A bot's HTML visual: main serves it at a frame address with a strict policy (no network).
  'viz.frame': z.strictObject({ html: z.string().min(1).max(VIZ_FRAME_HTML_MAX) }),
} as const;

export const composerResponseSchemas = {
  'chatTools.get': chatToolsSchema,
  'chatTools.set': chatToolsSchema,
  'fileView.open': fileViewOpenSchema,
  'fileView.save': fileViewSaveSchema,
  'viz.frame': vizFrameSchema,
} as const;

export type ComposerChannel = keyof typeof composerRequestSchemas;
