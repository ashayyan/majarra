import type { BridgeRequests, MajarraBridge } from '../bridge';
import { readBook, type SheetBook } from '../sheets/api';

/**
 * The file viewer over IPC (composer, 2026-12-19). The renderer never holds a path: it asks main
 * to open an attachment by id, a path a reply named (main judges it against the chat's folder), a
 * file of the library or of a folder, or one from main's own dialog, and gets a token and the text
 * back; a spreadsheet comes as an open book.
 */
export const FILE_VIEW_FORMATS = ['csv', 'tsv', 'text', 'markdown', 'json', 'pdf', 'sheet', 'image'] as const;
export type FileViewFormat = (typeof FILE_VIEW_FORMATS)[number];
export const FILE_VIEW_PROBLEMS = ['gone', 'outside', 'too_large', 'not_supported', 'locked_file', 'unreadable', 'canceled', 'changed', 'unwritable'] as const;
export type FileViewProblem = (typeof FILE_VIEW_PROBLEMS)[number];

export interface FileViewData {
  token: string;
  name: string;
  format: FileViewFormat;
  bytes: number;
  text: string;
  frameUrl?: string;
  canSave: boolean;
  savesAs: boolean;
  /** A spreadsheet, open. */
  book?: SheetBook;
}

/** What main opens. */
type FileViewAsk = BridgeRequests['fileView.open'];
/** What the viewer is asked to show: something main opens, or a book that is open. One that is `shared` is closed by who opened it. */
export type FileViewRequest = FileViewAsk | { book: SheetBook; shared?: true };
export type FileViewOpened = { ok: true; file: FileViewData } | { ok: false; problem: FileViewProblem };
export type FileViewSaved = { ok: true; bytes: number } | { ok: false; problem: FileViewProblem };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const FRAME = /^app:\/\/majarra\/frames\/[0-9a-f-]{36}(?:\.(?:pdf|png|jpg|webp))?$/;

function readProblem(data: Record<string, unknown>): FileViewProblem {
  return FILE_VIEW_PROBLEMS.find((p) => p === data.problem) ?? 'unreadable';
}

function data(answer: unknown): Record<string, unknown> | null {
  return isRecord(answer) && answer.ok === true && isRecord(answer.data) ? answer.data : null;
}

export async function openFileView(bridge: MajarraBridge, request: FileViewRequest): Promise<FileViewOpened> {
  if ('book' in request) return { ok: true, file: sheetFile(request.book) };
  let answer: unknown;
  try {
    answer = await bridge.invoke('fileView.open', request);
  } catch {
    return { ok: false, problem: 'unreadable' };
  }
  const d = data(answer);
  if (!d) return { ok: false, problem: 'unreadable' };
  if (d.ok !== true || !isRecord(d.file)) return { ok: false, problem: readProblem(d) };
  const f = d.file;
  const format = FILE_VIEW_FORMATS.find((x) => x === f.format);
  if (typeof f.token !== 'string' || typeof f.name !== 'string' || !format || typeof f.text !== 'string' || typeof f.bytes !== 'number') {
    return { ok: false, problem: 'unreadable' };
  }
  const book = readBook(f.book);
  if (format === 'sheet' && !book) return { ok: false, problem: 'unreadable' };
  return {
    ok: true,
    file: {
      token: f.token,
      name: f.name,
      format,
      bytes: f.bytes,
      text: f.text,
      ...(typeof f.frameUrl === 'string' && FRAME.test(f.frameUrl) && { frameUrl: f.frameUrl }),
      canSave: f.canSave === true,
      savesAs: f.savesAs === true,
      ...(book && { book }),
    },
  };
}

const sheetFile = (book: SheetBook): FileViewData => ({ token: book.token, name: book.name, format: 'sheet', bytes: 0, text: '', canSave: true, savesAs: book.savesAs, book });

export async function saveFileView(bridge: MajarraBridge, token: string, text: string): Promise<FileViewSaved> {
  let answer: unknown;
  try {
    answer = await bridge.invoke('fileView.save', { token, text });
  } catch {
    return { ok: false, problem: 'unwritable' };
  }
  const d = data(answer);
  if (!d) return { ok: false, problem: 'unwritable' };
  if (d.ok === true && typeof d.bytes === 'number') return { ok: true, bytes: d.bytes };
  return { ok: false, problem: readProblem(d) };
}

/** A size in plain units, Western digits: 12 B, 2 KB, 4.8 MB. */
export function sizeLabel(bytes: number): string {
  const one = (n: number) => String(Math.round(n * 10) / 10);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${one(bytes / 1024)} KB`;
  return `${one(bytes / (1024 * 1024))} MB`;
}

/** Whether the viewer opens a file of this name. */
export const viewableName = (name: string): boolean => /\.(csv|tsv|xlsx|xlsm|png|jpe?g|webp|txt|md|markdown|json|jsonl|log|pdf|ya?ml|xml|sql|toml|ini|html?|js|ts|tsx|jsx|py|css)$/i.test(name);
