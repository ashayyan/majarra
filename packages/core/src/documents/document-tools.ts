import { lstat, mkdir, realpath, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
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
  type DocumentSpec,
} from '@majarra/shared';
import type { ServedTools } from '../browser/browser-tools.js';
import type { McpToolHints } from '../mcp/client/mcp-client.js';
import { inspectDocument } from './inspect.js';
import { pdfUnsupported, writeDocument } from './write.js';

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
}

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

/** Words for a spec the schema refused, short enough for the bot to fix it. */
function refusal(error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] }): string {
  const first = error.issues.slice(0, 3).map((i) => `${i.path.map(String).join('.') || 'document'}: ${i.message}`);
  return `The document was not written: ${first.join('; ')}.`;
}

export class DocumentTools {
  readonly #dir: string;

  constructor(options: DocumentToolsOptions) {
    this.#dir = options.workspaceDir;
  }

  list(): Promise<{ name: string; description: string; inputSchema: Readonly<Record<string, unknown>> }[]> {
    return Promise.resolve([
      {
        name: WRITE,
        description:
          'Write a Word document (.docx), slide deck (.pptx) or PDF (.pdf) into the workspace from its words. ' +
          'Give blocks (headings, paragraphs, bullet lists) for .docx and .pdf, or slides (a title and up to 12 bullets each) for .pptx. ' +
          'Arabic is set right to left in .docx and .pptx; a .pdf takes Latin text only, so write Arabic as .docx. ' +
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
    if (signal?.aborted) return failed('The call was cancelled.');
    const parsed = documentSpecSchema.safeParse(args);
    if (!parsed.success) return failed(refusal(parsed.error));
    return this.write(parsed.data);
  }

  async write(spec: DocumentSpec): Promise<Result> {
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
    if (format === 'pdf') {
      const words = [spec.title, ...(spec.blocks ?? []).flatMap((b) => (b.kind === 'bullets' ? b.items : [b.text]))].join('\n');
      const bad = pdfUnsupported(words);
      if (bad.length > 0) return failed('The document was not written: a .pdf here takes Latin text only. Write it as .docx instead, which keeps Arabic and other scripts.');
    }
    try {
      await mkdir(path.dirname(full), { recursive: true });
      // A folder on the way that links out of the workspace would put the file elsewhere.
      if (!inside(base, path.join(await realpath(path.dirname(full)), path.basename(full)))) {
        return failed('The document was not written: the path must be inside the workspace.');
      }
      if (!spec.replace && (await exists(full))) return failed(`The document was not written: ${spec.path} already exists. Pass "replace": true to write over it.`);
      if ((await exists(full)) && (await lstat(full)).isSymbolicLink()) return failed('The document was not written: the path is a link.');
      const bytes = writeDocument(format, { title: spec.title, ...(spec.blocks && { blocks: spec.blocks }), ...(spec.slides && { slides: spec.slides }) });
      if (bytes.length > DOCUMENT_BYTES_MAX) return failed('The document was not written: it would be too large.');
      const check = inspectDocument(bytes, format);
      if (!check.ok) return failed(`The document was not written: ${check.detail}.`);
      const temp = `${full}.majarra-${process.pid}.tmp`;
      await writeFile(temp, bytes);
      await rename(temp, full);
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
