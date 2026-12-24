import { randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { copyFile, link, lstat, mkdir, realpath, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  DELIVERED_DOCUMENTS_MAX,
  DOCUMENT_BLOCKS_MAX,
  DOCUMENT_BULLETS_MAX,
  DOCUMENT_BYTES_MAX,
  DOCUMENT_PATH_MAX,
  DOCUMENT_SLIDES_MAX,
  DOCUMENT_TEXT_MAX,
  DOCUMENT_TITLE_MAX,
  documentFormatOf,
  documentSpecSchema,
  SLIDE_BULLETS_MAX,
  SLIDE_LINE_MAX,
  type DeliveredDocument,
  type DocumentFormat,
  type DocumentKeepProblem,
  type DocumentSpec,
  type DocumentWords,
} from '@majarra/shared';
import type { ServedTools } from '../browser/browser-tools.js';
import type { McpToolHints } from '../mcp/client/mcp-client.js';
import { moveInto } from '../workspace-tools/move-into.js';
import { inspectDocument } from './inspect.js';
import { documentHtml } from './html.js';
import { pdfUnsupported, writeDocument, type DocumentWords as WrittenWords } from './write.js';

/**
 * P12-O1: `documents__write` on the MCP bridge. The bot gives a document's words and shape; this
 * writes a Word, PowerPoint or PDF file into the workspace and reads it back, so the file a job
 * hands over always opens. It writes inside the workspace only, never over a file unless asked,
 * and goes through the bot's approval rules like any tool that changes files.
 */

export const DOCUMENT_TOOL_PREFIX = 'documents__';
const WRITE = `${DOCUMENT_TOOL_PREFIX}write`;
const HINTS: McpToolHints = { readOnly: false, destructive: false, idempotent: true, openWorld: false };
type Result = { readonly text: string; readonly isError: boolean };
const failed = (text: string): Result => ({ text, isError: true });

const str = (max: number) => ({ type: 'string', minLength: 1, maxLength: max });

const INPUT_SCHEMA = {
  type: 'object',
  properties: {
    path: { type: 'string', minLength: 5, maxLength: DOCUMENT_PATH_MAX, description: 'Where in the workspace, ending in .docx, .pptx or .pdf.' },
    title: str(DOCUMENT_TITLE_MAX),
    blocks: {
      type: 'array',
      minItems: 1,
      maxItems: DOCUMENT_BLOCKS_MAX,
      description: 'For .docx and .pdf: the document in order.',
      items: {
        oneOf: [
          { type: 'object', properties: { kind: { const: 'heading' }, text: str(DOCUMENT_TITLE_MAX), level: { enum: [1, 2] } }, required: ['kind', 'text'], additionalProperties: false },
          { type: 'object', properties: { kind: { const: 'paragraph' }, text: str(DOCUMENT_TEXT_MAX) }, required: ['kind', 'text'], additionalProperties: false },
          {
            type: 'object',
            properties: { kind: { const: 'bullets' }, items: { type: 'array', minItems: 1, maxItems: DOCUMENT_BULLETS_MAX, items: str(DOCUMENT_TEXT_MAX) } },
            required: ['kind', 'items'],
            additionalProperties: false,
          },
        ],
      },
    },
    slides: {
      type: 'array',
      minItems: 1,
      maxItems: DOCUMENT_SLIDES_MAX,
      description: 'For .pptx: one entry per slide; the first is the title slide.',
      items: {
        type: 'object',
        properties: { title: str(DOCUMENT_TITLE_MAX), bullets: { type: 'array', maxItems: SLIDE_BULLETS_MAX, items: str(SLIDE_LINE_MAX) } },
        required: ['title'],
        additionalProperties: false,
      },
    },
    replace: { type: 'boolean', description: 'Write over a file already at the path.' },
  },
  required: ['path', 'title'],
  additionalProperties: false,
} as const;

export interface DocumentToolsOptions {
  /** The workspace folder documents are written in. */
  readonly workspaceDir: string;
  readonly now?: () => number;
  readonly newId?: () => string;
  /**
   * Prints an HTML page to PDF (Chromium's print, in the desktop app), so a PDF takes any script.
   * Without it, or when it fails on Latin text, Majarra's own Latin-only writer is used. It gets a
   * page with no script and nothing to load.
   */
  readonly printPdf?: (html: string, signal?: AbortSignal) => Promise<Uint8Array>;
}

/** P12-O3b: a document id the review no longer knows (discarded, or pushed out by newer ones). */
export class DocumentNotFoundError extends Error {
  constructor() {
    super('Document not found');
    this.name = 'DocumentNotFoundError';
  }
}

interface Delivered {
  readonly id: string;
  readonly path: string;
  readonly format: DocumentFormat;
  words: DocumentWords;
  readonly at: number;
  kept: boolean;
}

const wordsOf = (spec: DocumentSpec): DocumentWords => ({
  title: spec.title,
  ...(spec.blocks && { blocks: spec.blocks }),
  ...(spec.slides && { slides: spec.slides }),
});

const inside = (base: string, full: string): boolean => {
  const rel = path.relative(base, full);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
};

async function exists(file: string): Promise<boolean> {
  try {
    await lstat(file);
    return true;
  } catch {
    return false;
  }
}

const CANCELLED = 'The call was cancelled.';

/**
 * Puts the finished temp file at `full` only if nothing is there yet, in one step: a hard link
 * fails when the name exists, so a write that started earlier is never overwritten. Where the
 * disk takes no links, an exclusive copy does the same. False when the file already exists.
 */
async function publishNew(temp: string, full: string): Promise<boolean> {
  try {
    await link(temp, full);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') return false;
    if (code !== 'EPERM' && code !== 'ENOTSUP' && code !== 'EXDEV' && code !== 'ENOSYS' && code !== 'EOPNOTSUPP') throw error;
  }
  try {
    await copyFile(temp, full, fsConstants.COPYFILE_EXCL);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw error;
  }
}

const LATIN_ONLY = 'The document was not written: a .pdf here takes Latin text only. Write it as .docx instead, which keeps every script.';

/** Words for a spec the schema refused, short enough for the bot to fix it. */
function refusal(error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] }): string {
  const first = error.issues.slice(0, 3).map((i) => `${i.path.map(String).join('.') || 'document'}: ${i.message}`);
  return `The document was not written: ${first.join('; ')}.`;
}

export class DocumentTools {
  readonly #dir: string;
  readonly #now: () => number;
  readonly #newId: () => string;
  readonly #printPdf: ((html: string, signal?: AbortSignal) => Promise<Uint8Array>) | undefined;
  /** P12-O3b: what the bots delivered this session, newest last, for the person to review. */
  #delivered: Delivered[] = [];

  constructor(options: DocumentToolsOptions) {
    this.#dir = options.workspaceDir;
    this.#now = options.now ?? Date.now;
    this.#newId = options.newId ?? randomUUID;
    this.#printPdf = options.printPdf;
  }

  list(): Promise<{ name: string; description: string; inputSchema: Readonly<Record<string, unknown>> }[]> {
    return Promise.resolve([
      {
        name: WRITE,
        description:
          'Write a Word document (.docx), slide deck (.pptx) or PDF (.pdf) into the workspace from its words. ' +
          'Give blocks (headings, paragraphs, bullet lists) for .docx and .pdf, or slides (a title and up to 12 bullets each) for .pptx. ' +
          (this.#printPdf
            ? 'Right-to-left text is set right to left in all three. '
            : 'Right-to-left text is set right to left in .docx and .pptx; a .pdf takes Latin text only, so write other scripts as .docx. ') +
          'To prove a job step, use evidence {"kind": "document", "path": the same path}.',
        inputSchema: INPUT_SCHEMA,
      },
    ]);
  }

  owns(name: string): boolean {
    return name === WRITE;
  }

  hints(fullName: string): { readonly hints: McpToolHints; readonly trusted: boolean } | undefined {
    return fullName === `mcp__majarra__${WRITE}` ? { hints: HINTS, trusted: true } : undefined;
  }

  async call(name: string, args: Readonly<Record<string, unknown>>, signal?: AbortSignal): Promise<Result> {
    if (!this.owns(name)) return failed('Majarra has no such document tool.');
    if (signal?.aborted) return failed(CANCELLED);
    const parsed = documentSpecSchema.safeParse(args);
    if (!parsed.success) return failed(refusal(parsed.error));
    const written = await this.write(parsed.data, signal);
    if (!written.isError) this.#deliver(parsed.data);
    return written;
  }

  #deliver(spec: DocumentSpec): void {
    const format = documentFormatOf(spec.path);
    if (format === null) return;
    const where = path.normalize(spec.path);
    // Written again at the same path: one entry, now waiting for review again.
    const kept = this.#delivered.filter((d) => d.path !== where);
    this.#delivered = [...kept, { id: this.#newId(), path: where, format, words: wordsOf(spec), at: this.#now(), kept: false }].slice(-DELIVERED_DOCUMENTS_MAX);
  }

  #view(d: Delivered): DeliveredDocument {
    return { id: d.id, name: path.basename(d.path), format: d.format, title: d.words.title, at: new Date(d.at).toISOString(), kept: d.kept };
  }

  #find(id: string): Delivered {
    const found = this.#delivered.find((d) => d.id === id);
    if (!found) throw new DocumentNotFoundError();
    return found;
  }

  /** P12-O3b: the documents delivered this session, newest first. Names only, never paths. */
  delivered(): DeliveredDocument[] {
    return [...this.#delivered].reverse().map((d) => this.#view(d));
  }

  /** P12-O3b: one delivered document's words, for the person to read and edit. */
  words(id: string): { document: DeliveredDocument; words: DocumentWords } {
    const d = this.#find(id);
    return { document: this.#view(d), words: structuredClone(d.words) };
  }

  /**
   * P12-O3b: keep a delivered document, with the person's edits written over the file. The edits
   * change the file only: nothing here reaches the bot or its chat.
   */
  async keep(id: string, words: DocumentWords): Promise<{ document: DeliveredDocument } | { problem: DocumentKeepProblem }> {
    const d = this.#find(id);
    if ((d.format === 'pptx') !== (words.slides !== undefined)) return { problem: 'not_written' };
    const written = await this.write({ path: d.path, ...words, replace: true });
    if (written.isError) return { problem: written.text.includes('Latin text only') ? 'pdf_latin' : 'not_written' };
    d.words = structuredClone(words);
    d.kept = true;
    return { document: this.#view(d) };
  }

  /** P12-O3b: delete a delivered document's file and forget it. A file already gone is fine. */
  async discard(id: string): Promise<void> {
    const d = this.#find(id);
    const base = await realpath(this.#dir);
    const full = path.resolve(base, d.path);
    if (!inside(base, full)) throw new DocumentNotFoundError();
    try {
      // Never through a link, the file's or a folder's on the way: only the file Majarra wrote.
      const real = path.join(await realpath(path.dirname(full)), path.basename(full));
      if (inside(base, real) && !(await lstat(full)).isSymbolicLink()) await unlink(full);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    this.#delivered = this.#delivered.filter((x) => x.id !== id);
  }

  async write(spec: DocumentSpec, signal?: AbortSignal): Promise<Result> {
    const format = documentFormatOf(spec.path);
    if (format === null) return failed('The document was not written: the path must end in .docx, .pptx or .pdf.');
    let base: string;
    try {
      base = await realpath(this.#dir);
    } catch {
      return failed('The document was not written: there is no workspace folder.');
    }
    const full = path.resolve(base, spec.path);
    if (!inside(base, full)) return failed('The document was not written: the path must be inside the workspace.');
    const latinOnly =
      format === 'pdf' && pdfUnsupported([spec.title, ...(spec.blocks ?? []).flatMap((b) => (b.kind === 'bullets' ? b.items : [b.text]))].join('\n')).length === 0;
    if (format === 'pdf' && !latinOnly && !this.#printPdf) return failed(LATIN_ONLY);
    try {
      await mkdir(path.dirname(full), { recursive: true });
      // A folder on the way that links out of the workspace would put the file elsewhere.
      if (!inside(base, path.join(await realpath(path.dirname(full)), path.basename(full)))) {
        return failed('The document was not written: the path must be inside the workspace.');
      }
      if (!spec.replace && (await exists(full))) return failed(`The document was not written: ${spec.path} already exists. Pass "replace": true to write over it.`);
      if ((await exists(full)) && (await lstat(full)).isSymbolicLink()) return failed('The document was not written: the path is a link.');
      const words: WrittenWords = { title: spec.title, ...(spec.blocks && { blocks: spec.blocks }), ...(spec.slides && { slides: spec.slides }) };
      let bytes: Buffer;
      if (format === 'pdf' && this.#printPdf) {
        const printed = await this.#printPdf(documentHtml(words), signal).then(
          (b) => Buffer.from(b.buffer, b.byteOffset, b.byteLength),
          () => null,
        );
        if (signal?.aborted) return failed(CANCELLED);
        // Printing failed: Latin text still has the built-in writer; any other script has nothing.
        if (printed === null && !latinOnly) return failed('The document was not written: the PDF could not be printed. Write it as .docx instead, which keeps every script.');
        bytes = printed ?? writeDocument('pdf', words);
      } else bytes = writeDocument(format, words);
      if (bytes.length > DOCUMENT_BYTES_MAX) return failed('The document was not written: it would be too large.');
      const check = inspectDocument(bytes, format);
      if (!check.ok) return failed(`The document was not written: ${check.detail}.`);
      // Stopped while it waited to print: write nothing, least of all over a file.
      if (signal?.aborted) return failed(CANCELLED);
      // Its own temp file: two writes to one path never share one.
      // Beside the file but with a short name of its own, so a name near the length limit still saves.
      const temp = path.join(path.dirname(full), `.majarra-${randomUUID()}.tmp`);
      await writeFile(temp, bytes);
      try {
        if (spec.replace) await moveInto(temp, full);
        else if (!(await publishNew(temp, full))) {
          // Another write made the file while this one was printing.
          return failed(`The document was not written: ${spec.path} already exists. Pass "replace": true to write over it.`);
        }
      } finally {
        await unlink(temp).catch(() => undefined);
      }
      const count = format === 'pptx' ? `${String(spec.slides?.length ?? 0)} slides` : `${String(spec.blocks?.length ?? 0)} blocks`;
      return { text: `Wrote ${spec.path} (${count}, ${String(bytes.length)} bytes). It opens; prove the step with {"kind": "document", "path": "${spec.path}"}.`, isError: false };
    } catch (error) {
      return failed(`The document was not written: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

/** The document tool beside the ones already served. A failing list below still offers it. */
export function withDocumentTools(rest: ServedTools, documents: DocumentTools): ServedTools {
  return {
    async list(context) {
      const own = await documents.list();
      const theirs = await rest.list(context).catch((): Awaited<ReturnType<ServedTools['list']>> => []);
      return [...own, ...theirs.filter((t) => !documents.owns(t.name))];
    },
    call(name, args, signal, context) {
      return documents.owns(name) ? documents.call(name, args, signal) : rest.call(name, args, signal, context);
    },
  };
}
