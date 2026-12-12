import { z } from 'zod';

/**
 * P12-O1: documents and slide decks a bot writes as a job's result. The bot gives the words and
 * their shape; Majarra writes the file itself (Word, PowerPoint or PDF) into the workspace, so the
 * file always opens. Nothing here runs or links anywhere: text only.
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

export const documentBlockSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('heading'), text: text(DOCUMENT_TITLE_MAX), level: z.union([z.literal(1), z.literal(2)]).optional() }),
  z.strictObject({ kind: z.literal('paragraph'), text: text(DOCUMENT_TEXT_MAX) }),
  z.strictObject({ kind: z.literal('bullets'), items: z.array(text(DOCUMENT_TEXT_MAX)).min(1).max(DOCUMENT_BULLETS_MAX) }),
]);
export type DocumentBlock = z.infer<typeof documentBlockSchema>;

export const slideSchema = z.strictObject({
  title: text(DOCUMENT_TITLE_MAX),
  bullets: z.array(text(SLIDE_LINE_MAX)).max(SLIDE_BULLETS_MAX).optional(),
});
export type Slide = z.infer<typeof slideSchema>;

/** What `documents__write` takes: a Word or PDF document from blocks, or a deck from slides. */
export const documentSpecSchema = z
  .strictObject({
    path: documentPath,
    title: text(DOCUMENT_TITLE_MAX),
    blocks: z.array(documentBlockSchema).min(1).max(DOCUMENT_BLOCKS_MAX).optional(),
    slides: z.array(slideSchema).min(1).max(DOCUMENT_SLIDES_MAX).optional(),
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
