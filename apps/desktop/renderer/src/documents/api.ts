/**
 * P12-O3b: documents a bot delivered, over the bridge. Checked and never throws, like the other
 * settings calls. Only a file's name comes here, never its path, and the person's edits go to main
 * as the file's new words: they change the file only and never reach the bot.
 */
import {
  DOCUMENT_BULLETS_MAX,
  DOCUMENT_FORMATS,
  DOCUMENT_TEXT_MAX,
  DOCUMENT_TITLE_MAX,
  SLIDE_BULLETS_MAX,
  SLIDE_LINE_MAX,
  type DeliveredDocumentView,
  type DocumentBlockView,
  type DocumentWordsView,
  type MajarraBridge,
  type SlideView,
} from '../bridge';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
/** The most letters in a table's heading, in one of its cells, and in the words that stand for a picture. */
export const TABLE_HEAD_MAX = 300;
export const TABLE_CELL_MAX = 1000;
export const PICTURE_TEXT_MAX = 300;
const areCells = (v: unknown): v is string[] => Array.isArray(v) && v.every((c) => typeof c === 'string');
const readPicture = (v: unknown): { path: string; alt: string } | null => (isRecord(v) && isText(v.path, 1024) && isText(v.alt, PICTURE_TEXT_MAX) ? { path: v.path, alt: v.alt } : null);

export function readDeliveredDocument(v: unknown): DeliveredDocumentView | null {
  if (!isRecord(v) || typeof v.id !== 'string' || !UUID.test(v.id) || !isText(v.name, 300) || !isText(v.title, DOCUMENT_TITLE_MAX)) return null;
  const format = DOCUMENT_FORMATS.find((f) => f === v.format);
  if (!format || typeof v.at !== 'string' || Number.isNaN(Date.parse(v.at)) || typeof v.kept !== 'boolean') return null;
  return { id: v.id, name: v.name, format, title: v.title, at: v.at, kept: v.kept };
}

function readBlock(v: unknown): DocumentBlockView | null {
  if (!isRecord(v)) return null;
  if (v.kind === 'heading' && isText(v.text, DOCUMENT_TITLE_MAX)) {
    return v.level === 1 || v.level === 2 ? { kind: 'heading', text: v.text, level: v.level } : { kind: 'heading', text: v.text };
  }
  if (v.kind === 'paragraph' && isText(v.text, DOCUMENT_TEXT_MAX)) return { kind: 'paragraph', text: v.text };
  if (v.kind === 'bullets' && Array.isArray(v.items) && v.items.length > 0 && v.items.every((i) => isText(i, DOCUMENT_TEXT_MAX))) {
    return { kind: 'bullets', items: v.items as string[] };
  }
  if (v.kind === 'table' && areCells(v.header) && Array.isArray(v.rows) && v.rows.every(areCells)) return { kind: 'table', header: v.header, rows: v.rows };
  const picture = v.kind === 'image' ? readPicture(v) : null;
  return picture && { kind: 'image', ...picture };
}

function readSlide(v: unknown): SlideView | null {
  if (!isRecord(v) || !isText(v.title, DOCUMENT_TITLE_MAX)) return null;
  const image = v.image === undefined ? undefined : readPicture(v.image);
  if (image === null || (v.bullets !== undefined && !(Array.isArray(v.bullets) && v.bullets.every((b) => isText(b, SLIDE_LINE_MAX))))) return null;
  return { title: v.title, ...(v.bullets !== undefined && { bullets: v.bullets as string[] }), ...(image && { image }) };
}

export function readDocumentWords(v: unknown): DocumentWordsView | null {
  if (!isRecord(v) || !isText(v.title, DOCUMENT_TITLE_MAX)) return null;
  if (Array.isArray(v.blocks) && v.slides === undefined) {
    const blocks = v.blocks.map(readBlock);
    return blocks.length > 0 && blocks.every((b) => b !== null) ? { title: v.title, blocks: blocks as DocumentBlockView[] } : null;
  }
  if (Array.isArray(v.slides) && v.blocks === undefined) {
    const slides = v.slides.map(readSlide);
    return slides.length > 0 && slides.every((s) => s !== null) ? { title: v.title, slides: slides as SlideView[] } : null;
  }
  return null;
}

type Answer = { ok: true; data: unknown } | { ok: false; code: string };

async function call<C extends 'documents.get' | 'documents.keep' | 'documents.discard' | 'documents.preview'>(
  bridge: MajarraBridge,
  channel: C,
  payload: Parameters<MajarraBridge['invoke']>[1] & object,
): Promise<Answer> {
  if (!bridge.channels.includes(channel)) return { ok: false, code: 'NOT_IMPLEMENTED' };
  let reply: unknown;
  try {
    reply = await bridge.invoke(channel, payload as never);
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(reply) || typeof reply.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!reply.ok) return { ok: false, code: isRecord(reply.error) && typeof reply.error.code === 'string' ? reply.error.code : 'BAD_RESPONSE' };
  return { ok: true, data: reply.data };
}

export type DocumentGetResult = { ok: true; document: DeliveredDocumentView; words: DocumentWordsView } | { ok: false; code: string };

export async function getDocument(bridge: MajarraBridge, id: string): Promise<DocumentGetResult> {
  const answer = await call(bridge, 'documents.get', { id });
  if (!answer.ok) return answer;
  const document = isRecord(answer.data) ? readDeliveredDocument(answer.data.document) : null;
  const words = isRecord(answer.data) ? readDocumentWords(answer.data.words) : null;
  return document && words ? { ok: true, document, words } : { ok: false, code: 'BAD_RESPONSE' };
}

export type DocumentKeepResult =
  | { ok: true; document: DeliveredDocumentView }
  | { ok: false; code: 'pdf_latin' | 'not_written' | (string & {}) };

export async function keepDocument(bridge: MajarraBridge, id: string, words: DocumentWordsView): Promise<DocumentKeepResult> {
  const answer = await call(bridge, 'documents.keep', { id, words });
  if (!answer.ok) return answer;
  if (!isRecord(answer.data)) return { ok: false, code: 'BAD_RESPONSE' };
  if (answer.data.problem === 'pdf_latin' || answer.data.problem === 'not_written') return { ok: false, code: answer.data.problem };
  const document = readDeliveredDocument(answer.data.document);
  return document ? { ok: true, document } : { ok: false, code: 'BAD_RESPONSE' };
}

const PAGES = /^app:\/\/majarra\/frames\/[0-9a-f-]{36}\.pdf$/;

/** The words as the pages they make, for the frame. The file is not changed. */
export async function previewDocument(bridge: MajarraBridge, id: string, words: DocumentWordsView): Promise<{ ok: true; url: string } | { ok: false; code: string }> {
  const answer = await call(bridge, 'documents.preview', { id, words });
  if (!answer.ok) return answer;
  const { url, problem } = isRecord(answer.data) ? answer.data : {};
  if (typeof url === 'string' && PAGES.test(url)) return { ok: true, url };
  return { ok: false, code: typeof problem === 'string' ? problem : 'BAD_RESPONSE' };
}

export async function discardDocument(bridge: MajarraBridge, id: string): Promise<{ ok: true } | { ok: false; code: string }> {
  const answer = await call(bridge, 'documents.discard', { id });
  if (!answer.ok) return answer;
  return isRecord(answer.data) && answer.data.discarded === true ? { ok: true } : { ok: false, code: 'BAD_RESPONSE' };
}

/** The words as the review edits them: a bullet list or a slide's bullets as one line each. */
export type EditBlock =
  | { kind: 'heading'; text: string; level?: 1 | 2 }
  | { kind: 'paragraph'; text: string }
  | { kind: 'bullets'; lines: string }
  | { kind: 'table'; header: string[]; rows: string[][] }
  | { kind: 'image'; path: string; alt: string };
export interface EditSlide {
  title: string;
  lines: string;
  image?: { path: string; alt: string };
}
export interface DocumentEdit {
  title: string;
  blocks?: EditBlock[];
  slides?: EditSlide[];
}

export function toEdit(words: DocumentWordsView): DocumentEdit {
  if (words.slides) return { title: words.title, slides: words.slides.map((s) => ({ title: s.title, lines: (s.bullets ?? []).join('\n'), ...(s.image && { image: s.image }) })) };
  return {
    title: words.title,
    blocks: (words.blocks ?? []).map((b): EditBlock => (b.kind === 'bullets' ? { kind: 'bullets', lines: b.items.join('\n') } : { ...b })),
  };
}

const linesOf = (text: string): string[] =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');

export type EditProblem = 'titleBlank' | 'partBlank' | 'tooLong';

/** What stops a keep, checked before any call. */
export function editProblems(edit: DocumentEdit): EditProblem[] {
  const problems = new Set<EditProblem>();
  if (edit.title.trim() === '') problems.add('titleBlank');
  if (edit.title.length > DOCUMENT_TITLE_MAX) problems.add('tooLong');
  for (const b of edit.blocks ?? []) {
    if (b.kind === 'bullets') {
      const lines = linesOf(b.lines);
      if (lines.length === 0) problems.add('partBlank');
      if (lines.length > DOCUMENT_BULLETS_MAX || lines.some((l) => l.length > DOCUMENT_TEXT_MAX)) problems.add('tooLong');
    } else if (b.kind === 'image') {
      if (b.alt.trim() === '') problems.add('partBlank');
    } else if (b.kind !== 'table') {
      if (b.text.trim() === '') problems.add('partBlank');
      if (b.text.length > (b.kind === 'heading' ? DOCUMENT_TITLE_MAX : DOCUMENT_TEXT_MAX)) problems.add('tooLong');
    }
  }
  for (const s of edit.slides ?? []) {
    if (s.title.trim() === '' || s.image?.alt.trim() === '') problems.add('partBlank');
    const lines = linesOf(s.lines);
    if (s.title.length > DOCUMENT_TITLE_MAX || lines.length > SLIDE_BULLETS_MAX || lines.some((l) => l.length > SLIDE_LINE_MAX)) problems.add('tooLong');
  }
  return [...problems];
}

/** The edit as words main writes into the file. Call only when editProblems is empty. */
export function fromEdit(edit: DocumentEdit): DocumentWordsView {
  const title = edit.title.trim();
  if (edit.slides) {
    return {
      title,
      slides: edit.slides.map((s) => {
        const bullets = linesOf(s.lines);
        return { title: s.title.trim(), ...(bullets.length > 0 && { bullets }), ...(s.image && { image: { ...s.image, alt: s.image.alt.trim() } }) };
      }),
    };
  }
  return {
    title,
    blocks: (edit.blocks ?? []).map((b): DocumentBlockView => {
      if (b.kind === 'bullets') return { kind: 'bullets', items: linesOf(b.lines) };
      if (b.kind === 'table') return b;
      return b.kind === 'image' ? { ...b, alt: b.alt.trim() } : { ...b, text: b.text.trim() };
    }),
  };
}
