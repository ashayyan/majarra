import { z } from 'zod';

/**
 * P12-O1: documents and slide decks a bot writes as a job's result. The bot gives the words and
 * their shape; Majarra writes the file itself (Word, PowerPoint or PDF) into the workspace, so the
 * file always opens. Nothing here runs or links anywhere: words, tables and pictures from the chat's
 * folder only.
 */
export const DOCUMENT_FORMATS = ['docx', 'pptx', 'pdf'] as const;
export type DocumentFormat = (typeof DOCUMENT_FORMATS)[number];

export const DOCUMENT_TITLE_MAX = 200;
export const DOCUMENT_TEXT_MAX = 5000;
export const DOCUMENT_BLOCKS_MAX = 500;
export const DOCUMENT_BULLETS_MAX = 50;
export const DOCUMENT_SLIDES_MAX = 100;
export const SLIDE_BULLETS_MAX = 12;
export const SLIDE_LINE_MAX = 300;
export const DOCUMENT_PATH_MAX = 300;
/** The largest file Majarra writes or opens to check, in bytes. */
export const DOCUMENT_BYTES_MAX = 20 * 1024 * 1024;

const text = (max: number) => z.string().trim().min(1).max(max);

/** A relative path in the workspace whose extension names the format. */
const documentPath = z
  .string()
  .trim()
  .min(5)
  .max(DOCUMENT_PATH_MAX)
  .refine((p) => !p.startsWith('/') && !/^[a-z]:/i.test(p) && !p.split(/[\\/]/).includes('..'), 'a path inside the workspace')
  .refine((p) => /\.(docx|pptx|pdf)$/i.test(p), 'a .docx, .pptx or .pdf file');

/** A PNG or JPEG in the folder of the chat. Main judges the path when the document is written. */
const documentImagePath = z.string().trim().min(5).max(DOCUMENT_PATH_MAX).regex(/\.(?:png|jpe?g)$/i);
const documentLook = z.enum(['plain', 'blue', 'green', 'red']);
const pictureText = text(300);
const TABLE_COLUMNS_MAX = 12;

export const documentBlockSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('heading'), text: text(DOCUMENT_TITLE_MAX), level: z.union([z.literal(1), z.literal(2)]).optional() }),
  z.strictObject({ kind: z.literal('paragraph'), text: text(DOCUMENT_TEXT_MAX) }),
  z.strictObject({ kind: z.literal('bullets'), items: z.array(text(DOCUMENT_TEXT_MAX)).min(1).max(DOCUMENT_BULLETS_MAX) }),
  z.strictObject({
    kind: z.literal('table'),
    header: z.array(z.string().max(300)).min(1).max(TABLE_COLUMNS_MAX),
    rows: z.array(z.array(z.string().max(1000)).max(TABLE_COLUMNS_MAX)).min(1).max(200),
  }),
  z.strictObject({ kind: z.literal('image'), path: documentImagePath, alt: pictureText }),
]);
export type DocumentBlock = z.infer<typeof documentBlockSchema>;

export const slideSchema = z.strictObject({
  title: text(DOCUMENT_TITLE_MAX),
  bullets: z.array(text(SLIDE_LINE_MAX)).max(SLIDE_BULLETS_MAX).optional(),
  image: z.strictObject({ path: documentImagePath, alt: pictureText }).optional(),
});
export type Slide = z.infer<typeof slideSchema>;

/** What `documents__write` takes: a Word or PDF document from blocks, or a deck from slides. */
export const documentSpecSchema = z
  .strictObject({
    path: documentPath,
    title: text(DOCUMENT_TITLE_MAX),
    blocks: z.array(documentBlockSchema).min(1).max(DOCUMENT_BLOCKS_MAX).optional(),
    slides: z.array(slideSchema).min(1).max(DOCUMENT_SLIDES_MAX).optional(),
    /** The colour of the titles and headings. */
    look: documentLook.optional(),
    /** Write over a file already at the path. */
    replace: z.boolean().optional(),
  })
  .refine((s) => (documentFormatOf(s.path) === 'pptx' ? s.slides !== undefined && s.blocks === undefined : s.blocks !== undefined && s.slides === undefined), {
    message: 'a .pptx takes slides; a .docx or .pdf takes blocks',
  });
export type DocumentSpec = z.infer<typeof documentSpecSchema>;

/** The format a path's extension names, or null. */
export function documentFormatOf(path: string): DocumentFormat | null {
  const m = /\.(docx|pptx|pdf)$/i.exec(path.trim());
  return m ? (m[1]?.toLowerCase() as DocumentFormat) : null;
}

/**
 * P12-O3b: documents a bot delivered, for the person to review and edit before keeping them. Only
 * the file's name crosses to the window, never its path. Edits change the file and nothing else: the
 * bot sees them only when it reads the file again.
 */
export const DELIVERED_DOCUMENTS_MAX = 20;

export const deliveredDocumentSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().min(1).max(DOCUMENT_PATH_MAX),
  format: z.enum(DOCUMENT_FORMATS),
  title: z.string().min(1).max(DOCUMENT_TITLE_MAX),
  at: z.iso.datetime(),
  /** The person kept it, with or without edits. */
  kept: z.boolean(),
});
export type DeliveredDocument = z.infer<typeof deliveredDocumentSchema>;

/** A document's words, as the bot gave them or as the person edited them. */
export const documentWordsSchema = z
  .strictObject({
    title: text(DOCUMENT_TITLE_MAX),
    blocks: z.array(documentBlockSchema).min(1).max(DOCUMENT_BLOCKS_MAX).optional(),
    slides: z.array(slideSchema).min(1).max(DOCUMENT_SLIDES_MAX).optional(),
    /** Left out by the person's screen, a document keeps the look it had. */
    look: documentLook.optional(),
  })
  .refine((w) => (w.blocks === undefined) !== (w.slides === undefined), { message: 'blocks or slides, not both' });
export type DocumentWords = z.infer<typeof documentWordsSchema>;

/** Why an edit was not kept: a PDF takes Latin text only, or the file could not be written. */
export const DOCUMENT_KEEP_PROBLEMS = ['pdf_latin', 'not_written'] as const;

const documentId = z.strictObject({ id: z.uuid() });

export const documentRequestSchemas = {
  'documents.list': z.strictObject({}),
  'documents.get': documentId,
  // The edited words replace the file's; a .pptx takes slides, a .docx or .pdf blocks.
  'documents.keep': z.strictObject({ id: z.uuid(), words: documentWordsSchema }),
  // Deletes the file the bot wrote and forgets it.
  'documents.discard': documentId,
} as const;

export const documentResponseSchemas = {
  'documents.list': z.strictObject({ documents: z.array(deliveredDocumentSchema).max(DELIVERED_DOCUMENTS_MAX) }),
  'documents.get': z.strictObject({ document: deliveredDocumentSchema, words: documentWordsSchema }),
  'documents.keep': z.union([z.strictObject({ document: deliveredDocumentSchema }), z.strictObject({ problem: z.enum(DOCUMENT_KEEP_PROBLEMS) })]),
  'documents.discard': z.strictObject({ discarded: z.literal(true) }),
} as const;

export type DocumentChannel = keyof typeof documentRequestSchemas;
export type DocumentKeepProblem = (typeof DOCUMENT_KEEP_PROBLEMS)[number];
export type DocumentsListResponse = z.output<(typeof documentResponseSchemas)['documents.list']>;
export type DocumentsGetResponse = z.output<(typeof documentResponseSchemas)['documents.get']>;
export type DocumentsKeepResponse = z.output<(typeof documentResponseSchemas)['documents.keep']>;
