import { z } from 'zod';
import { DOCUMENT_KEEP_PROBLEMS, documentWordsSchema } from './documents.js';

/** document, deck, pdf, sheet, image, page, text, data, board, link. No list: a later package may add one. */
export const libraryKind = z.string().regex(/^[a-z]{2,20}$/);
export const LIBRARY_SOURCES = ['file', 'board', 'link'] as const;
export const libraryItemSchema = z.strictObject({
  id: z.uuid(), kind: libraryKind, title: z.string().max(200), name: z.string().max(300), source: z.enum(LIBRARY_SOURCES),
  /** source 'board' only: the board to open. */
  boardId: z.uuid().optional(),
  botId: z.uuid().nullable(), threadId: z.uuid().nullable(), bytes: z.number().int().min(0).nullable(), at: z.iso.datetime(),
  kept: z.boolean(),
  /** The file is no longer where it was made. */
  missing: z.boolean(),
  /** A document whose words can still be read and edited here. */
  words: z.boolean(),
});
export type LibraryItem = z.output<typeof libraryItemSchema>;

/** 'work': the bots' workspace. 'chat:<id>': that chat's own folder. A uuid: a folder the person added. */
export const folderRootId = z.union([z.literal('work'), z.string().regex(/^chat:[0-9a-f-]{36}$/), z.uuid()]);
/** Relative to its root, with forward slashes; '' is the root itself. Main judges it. */
export const folderPath = z.string().max(1024);
export const folderRootSchema = z.strictObject({ id: folderRootId, name: z.string().max(255), removable: z.boolean() });
export const folderEntrySchema = z.strictObject({ name: z.string().max(255), folder: z.boolean(), bytes: z.number().int().min(0).nullable(), at: z.iso.datetime().nullable(), opens: z.boolean() });
export const FOLDER_PROBLEMS = ['gone', 'outside', 'taken', 'bad_name', 'in_use', 'unreadable'] as const;

export const libraryRequestSchemas = {
  'library.list': z.strictObject({ find: z.string().max(200).optional(), kind: libraryKind.optional(), botId: z.uuid().optional(), before: z.iso.datetime().optional() }),
  'library.act': z.strictObject({ id: z.uuid(), action: z.enum(['reveal', 'trash', 'forget', 'keep']) }),
  'folder.roots': z.strictObject({ threadId: z.uuid().nullable() }),
  // Main's own folder dialog.
  'folder.add': z.strictObject({}),
  'folder.remove': z.strictObject({ id: z.uuid() }),
  'folder.list': z.strictObject({ root: folderRootId, path: folderPath }),
  'folder.act': z.union([
    z.strictObject({ root: folderRootId, path: folderPath.min(1), action: z.enum(['reveal', 'trash']) }),
    z.strictObject({ root: folderRootId, path: folderPath.min(1), action: z.literal('rename'), name: z.string().trim().min(1).max(255) }),
  ]),
  'documents.preview': z.strictObject({ id: z.uuid(), words: documentWordsSchema }),
} as const;
const roots = z.strictObject({ roots: z.array(folderRootSchema).max(100) });
export const libraryResponseSchemas = {
  'library.list': z.strictObject({ items: z.array(libraryItemSchema).max(50), more: z.boolean() }),
  'library.act': z.strictObject({ done: z.literal(true) }),
  'folder.roots': roots,
  'folder.add': roots,
  'folder.remove': roots,
  'folder.list': z.union([z.strictObject({ ok: z.literal(true), entries: z.array(folderEntrySchema).max(1000), more: z.boolean() }), z.strictObject({ ok: z.literal(false), problem: z.enum(FOLDER_PROBLEMS) })]),
  'folder.act': z.union([z.strictObject({ ok: z.literal(true) }), z.strictObject({ ok: z.literal(false), problem: z.enum(FOLDER_PROBLEMS) })]),
  'documents.preview': z.union([z.strictObject({ url: z.string().regex(/^app:\/\/majarra\/frames\/[0-9a-f-]{36}\.pdf$/) }), z.strictObject({ problem: z.enum(DOCUMENT_KEEP_PROBLEMS) })]),
} as const;
export type LibraryChannel = keyof typeof libraryRequestSchemas;
export type LibraryResponses = { [K in LibraryChannel]: z.output<(typeof libraryResponseSchemas)[K]> };
