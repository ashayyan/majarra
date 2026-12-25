import { randomUUID } from 'node:crypto';
import { lstat, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  CHAT_TOOLS_MAX,
  documentFormatOf,
  FILE_VIEW_BYTES_MAX,
  FILE_VIEW_FRAME_PREFIX,
  FILE_VIEW_TEXT_MAX,
  type ChatToolsResponse,
  type FileViewFormat,
  type FileViewOpenResponse,
  type FileViewProblem,
  type FileViewSaveResponse,
} from '@majarra/shared';
import { imageFormatOf, inspectDocument, type ChatToolChoices } from '@majarra/core';
import type { ToOpen } from './library.js';
import type { OpenedSheet, SheetService } from './sheets.js';
import { WORKSPACE_TOOL_ID } from './workspace-tools.js';

/**
 * The composer (2026-12-19), main's side. Main keeps every path: the renderer opens a file by an
 * attachment id, a path a reply named (judged here against the chat's own folder) or main's own
 * dialog, and gets back a token and the text. A save checks the file again before writing.
 *
 * A bot's HTML visual and a PDF are served at app://majarra/frames/<token> with their own strict
 * policy: the HTML may run inline script in an opaque, sandboxed origin with no network at all. A
 * picture is served the same way and may do nothing. A spreadsheet opens as a book (sheets.ts).
 */

/** Frames kept at once; the oldest goes first. */
export const FRAMES_MAX = 40;
/** Files the viewer keeps open at once, and attachments it remembers the source of. */
export const FILE_VIEWS_MAX = 50;

/** The policy a bot's HTML visual runs under: inline script and style only, nothing fetched, sandboxed. */
export const VIZ_FRAME_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  "connect-src 'none'",
  "frame-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  'frame-ancestors app://majarra',
  'sandbox allow-scripts',
].join('; ');

/** The pictures the viewer shows. An SVG is a page that can hold script, so it is not one of them. */
const PICTURES = {
  PNG: { end: '.png', type: 'image/png' },
  JPEG: { end: '.jpg', type: 'image/jpeg' },
  WebP: { end: '.webp', type: 'image/webp' },
} as const;
const PICTURE_POLICY = "default-src 'none'; sandbox";

type Frame = { kind: 'html'; html: string } | { kind: 'pdf'; bytes: Uint8Array } | { kind: 'image'; format: keyof typeof PICTURES; bytes: Uint8Array };

const endOf = (frame: Frame): string => (frame.kind === 'html' ? '' : frame.kind === 'pdf' ? '.pdf' : PICTURES[frame.format].end);

/** HTML visuals, PDFs and pictures the viewer shows, by token. */
export class FrameStore {
  readonly #frames = new Map<string, Frame>();
  readonly #newId: () => string;

  constructor(options: { newId?: () => string } = {}) {
    this.#newId = options.newId ?? randomUUID;
  }

  /** Keep a frame; answers its address. */
  put(frame: Frame): string {
    while (this.#frames.size >= FRAMES_MAX) {
      const oldest = this.#frames.keys().next().value;
      if (oldest === undefined) break;
      this.#frames.delete(oldest);
    }
    const token = this.#newId();
    this.#frames.set(token, frame);
    return `${FILE_VIEW_FRAME_PREFIX}${token}${endOf(frame)}`;
  }

  /** The response for an app:// request that is a frame address, or null when it is not one. */
  response(url: string): Response | null {
    if (!url.startsWith(FILE_VIEW_FRAME_PREFIX)) return null;
    const match = /^([0-9a-f-]{36})(\.[a-z]+)?$/.exec(url.slice(FILE_VIEW_FRAME_PREFIX.length).split(/[?#]/, 1)[0] ?? '');
    const frame = match ? this.#frames.get(match[1] ?? '') : undefined;
    if (!match || !frame || endOf(frame) !== (match[2] ?? '')) return new Response('Not found', { status: 404 });
    if (frame.kind === 'html') {
      return new Response(frame.html, {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy': VIZ_FRAME_POLICY,
          'x-content-type-options': 'nosniff',
          'cache-control': 'no-store',
        },
      });
    }
    const type = frame.kind === 'pdf' ? { 'content-type': 'application/pdf' } : { 'content-type': PICTURES[frame.format].type, 'content-security-policy': PICTURE_POLICY };
    return new Response(new Uint8Array(frame.bytes), {
      headers: { ...type, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' },
    });
  }
}

/** True for a frame address a subframe of the window may load. */
export const isFrameUrl = (url: string): boolean => /^app:\/\/majarra\/frames\/[0-9a-f-]{36}(?:\.(?:pdf|png|jpg|webp))?$/.test(url);

const TEXT_EXTENSIONS = new Set([
  'txt', 'log', 'xml', 'html', 'htm', 'yaml', 'yml', 'ini', 'toml', 'sql', 'srt', 'vtt', 'tex',
  'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'cs', 'c', 'h', 'cpp', 'hpp',
  'php', 'swift', 'sh', 'ps1', 'bat', 'css', 'scss',
]);

/** The viewer's format for a file name, or null when the viewer does not open it. */
export function fileViewFormatOf(name: string): FileViewFormat | null {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  if (ext === 'pdf') return ext;
  if (ext === 'xlsx' || ext === 'xlsm' || ext === 'csv' || ext === 'tsv') return 'sheet';
  if (ext === 'png' || ext === 'jpg' || ext === 'jpeg' || ext === 'webp') return 'image';
  if (ext === 'md' || ext === 'markdown') return 'markdown';
  if (ext === 'json' || ext === 'jsonl') return 'json';
  return TEXT_EXTENSIONS.has(ext) ? 'text' : null;
}

/** Whether a file of this name holds text, so that the viewer may write some in it. */
const holdsText = (name: string): boolean => /\.[ct]sv$/i.test(name) || ['text', 'markdown', 'json'].includes(fileViewFormatOf(name) ?? '');

/** Bytes as text, or null when they are not UTF-8 text. */
function asText(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return text.startsWith('\uFEFF') ? text.slice(1) : text;
  } catch {
    return null;
  }
}

/** Where an attached file came from: a path main's dialog gave, or the bytes the person dropped. */
export type FileSource = { path: string } | { name: string; bytes: Uint8Array };

interface Open {
  readonly name: string;
  readonly format: FileViewFormat;
  path: string | null;
  /** The file as it was when opened or last saved, to tell a change on disk. */
  stamp: { size: number; mtimeMs: number } | null;
}

export interface FileFs {
  lstat(p: string): Promise<{ isFile(): boolean; isSymbolicLink(): boolean; size: number; mtimeMs: number }>;
  readFile(p: string): Promise<Uint8Array>;
  writeFile(p: string, text: string): Promise<void>;
  realpath(p: string): Promise<string>;
}

export interface FileViewDeps {
  frames: FrameStore;
  /** The chat's own folder: its git copy, else the bots' workspace. */
  folderFor: (threadId: string) => string;
  showOpenDialog: (options: { title: string; defaultPath: string; properties: ['openFile'] }) => Promise<{ canceled: boolean; filePaths: string[] }>;
  showSaveDialog: (options: { title: string; defaultPath: string }) => Promise<{ canceled: boolean; filePath?: string | undefined }>;
  defaultDir: () => string;
  sheets: Pick<SheetService, 'openPath' | 'openBytes'>;
  /** Where a file of the library or of a folder is (LibraryService.toOpen). */
  toOpen: (of: ToOpen) => Promise<{ readonly ok: true; readonly path: string; readonly threadId: string | null } | { readonly ok: false; readonly problem: FileViewProblem }>;
  fs?: FileFs;
  newId?: () => string;
}

const WORDS = Object.freeze({ open: 'Open a file', save: 'Save the file' });

const nodeFs: FileFs = {
  lstat: (p) => lstat(p),
  readFile: async (p) => new Uint8Array(await readFile(p)),
  writeFile: (p, text) => writeFile(p, text, 'utf8'),
  realpath: (p) => realpath(p),
};

/** True when `target` is `base` or inside it. */
export function isInside(base: string, target: string): boolean {
  const rel = path.relative(base, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export class FileViewService {
  readonly #deps: FileViewDeps;
  readonly #fs: FileFs;
  readonly #newId: () => string;
  readonly #sources = new Map<string, FileSource>();
  readonly #open = new Map<string, Open>();

  constructor(deps: FileViewDeps) {
    this.#deps = deps;
    this.#fs = deps.fs ?? nodeFs;
    this.#newId = deps.newId ?? randomUUID;
  }

  /** Remember where an attached file came from, so the viewer can open it from its chip. */
  remember(attachmentId: string, source: FileSource): void {
    if (fileViewFormatOf(path.basename('path' in source ? source.path : source.name)) === null) return;
    cap(this.#sources);
    this.#sources.set(attachmentId, source);
  }

  async openAttachment(attachmentId: string): Promise<FileViewOpenResponse> {
    const source = this.#sources.get(attachmentId);
    if (!source) return { ok: false, problem: 'gone' };
    if ('bytes' in source) return this.#show(source.name, source.bytes, null, null);
    return this.#openPath(source.path, null);
  }

  /** A path a reply named: relative to the chat's own folder, or absolute inside it. */
  async openNamed(threadId: string, named: string): Promise<FileViewOpenResponse> {
    if (named.includes('\0')) return { ok: false, problem: 'outside' };
    const cleaned = named.replace(/^file:\/\//i, '');
    let base: string;
    let target: string;
    try {
      base = await this.#fs.realpath(this.#deps.folderFor(threadId));
      target = await this.#fs.realpath(path.resolve(base, cleaned));
    } catch {
      return { ok: false, problem: 'gone' };
    }
    if (!isInside(base, target)) return { ok: false, problem: 'outside' };
    return this.#openPath(target, threadId);
  }

  /** A file of the library, or one in a folder the person gave. */
  async openKept(of: ToOpen): Promise<FileViewOpenResponse> {
    const found = await this.#deps.toOpen(of);
    return found.ok ? this.#openPath(found.path, found.threadId) : found;
  }

  async pick(): Promise<FileViewOpenResponse> {
    const answer = await this.#deps.showOpenDialog({ title: WORDS.open, defaultPath: this.#deps.defaultDir(), properties: ['openFile'] });
    const picked = answer.filePaths[0];
    if (answer.canceled || picked === undefined) return { ok: false, problem: 'canceled' };
    return this.#openPath(picked, null);
  }

  async save(token: string, text: string): Promise<FileViewSaveResponse> {
    const open = this.#open.get(token);
    if (!open) return { ok: false, problem: 'gone' };
    if (open.format === 'pdf' || open.format === 'image') return { ok: false, problem: 'not_supported' };
    if (text.length > FILE_VIEW_TEXT_MAX) return { ok: false, problem: 'too_large' };
    let target = open.path;
    if (target === null) {
      const answer = await this.#deps.showSaveDialog({ title: WORDS.save, defaultPath: path.join(this.#deps.defaultDir(), open.name) });
      if (answer.canceled || !answer.filePath) return { ok: false, problem: 'canceled' };
      target = answer.filePath;
      if (!holdsText(target)) return { ok: false, problem: 'not_supported' };
    } else {
      try {
        const now = await this.#fs.lstat(target);
        if (!now.isFile() || now.isSymbolicLink()) return { ok: false, problem: 'unwritable' };
        if (open.stamp && (now.size !== open.stamp.size || now.mtimeMs !== open.stamp.mtimeMs)) return { ok: false, problem: 'changed' };
      } catch {
        return { ok: false, problem: 'gone' };
      }
    }
    try {
      await this.#fs.writeFile(target, text);
      const after = await this.#fs.lstat(target);
      open.path = target;
      open.stamp = { size: after.size, mtimeMs: after.mtimeMs };
      return { ok: true, bytes: after.size };
    } catch {
      return { ok: false, problem: 'unwritable' };
    }
  }

  async #openPath(filePath: string, threadId: string | null): Promise<FileViewOpenResponse> {
    let stat;
    try {
      stat = await this.#fs.lstat(filePath);
    } catch {
      return { ok: false, problem: 'gone' };
    }
    if (!stat.isFile() || stat.isSymbolicLink()) return { ok: false, problem: 'unreadable' };
    const format = fileViewFormatOf(path.basename(filePath));
    if (format === null) return { ok: false, problem: 'not_supported' };
    if (format === 'sheet') return openBook(await this.#deps.sheets.openPath(filePath, threadId));
    if (stat.size > FILE_VIEW_BYTES_MAX) return { ok: false, problem: 'too_large' };
    let bytes: Uint8Array;
    try {
      bytes = await this.#fs.readFile(filePath);
    } catch {
      return { ok: false, problem: 'unreadable' };
    }
    return this.#show(path.basename(filePath), bytes, filePath, { size: stat.size, mtimeMs: stat.mtimeMs });
  }

  async #show(name: string, bytes: Uint8Array, filePath: string | null, stamp: Open['stamp']): Promise<FileViewOpenResponse> {
    const format = fileViewFormatOf(name);
    if (format === null) return { ok: false, problem: 'not_supported' };
    if (format === 'sheet') return openBook(await this.#deps.sheets.openBytes(name, bytes, null));
    if (bytes.byteLength > FILE_VIEW_BYTES_MAX) return { ok: false, problem: 'too_large' };
    let text: string;
    let frameUrl: string | undefined;
    if (format === 'pdf' || documentFormatOf(name) === 'pdf') {
      const read = inspectDocument(bytes, 'pdf');
      text = read.ok ? read.text.slice(0, FILE_VIEW_TEXT_MAX) : '';
      frameUrl = this.#deps.frames.put({ kind: 'pdf', bytes });
    } else if (format === 'image') {
      const picture = imageFormatOf(bytes);
      if (picture === null || picture === 'GIF') return { ok: false, problem: 'unreadable' };
      text = '';
      frameUrl = this.#deps.frames.put({ kind: 'image', format: picture, bytes });
    } else {
      const decoded = asText(bytes);
      if (decoded === null) return { ok: false, problem: 'unreadable' };
      if (decoded.length > FILE_VIEW_TEXT_MAX) return { ok: false, problem: 'too_large' };
      text = decoded;
    }
    cap(this.#open);
    const token = this.#newId();
    this.#open.set(token, { name, format, path: filePath, stamp });
    const fixed = format === 'pdf' || format === 'image';
    return {
      ok: true,
      file: {
        token,
        name: name.slice(0, 255) || 'file',
        format,
        bytes: bytes.byteLength,
        text,
        ...(frameUrl !== undefined && { frameUrl }),
        canSave: !fixed,
        savesAs: !fixed && filePath === null,
      },
    };
  }
}

/** An open book as the viewer hears of it: it asks for the cells itself. */
function openBook(opened: OpenedSheet): FileViewOpenResponse {
  if (!opened.ok) return opened;
  const { book, bytes } = opened;
  return { ok: true, file: { token: book.token, name: book.name, format: 'sheet', bytes, text: '', canSave: !book.readOnly, savesAs: book.savesAs, book } };
}

function cap<V>(map: Map<string, V>): void {
  while (map.size >= FILE_VIEWS_MAX) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

type ToolSource = { readonly id: string; readonly name: string; readonly local: boolean };

/** Files and commands for a model that has none of its own: turned off for a chat like an app. */
const WORKSPACE: ToolSource = { id: WORKSPACE_TOOL_ID, name: 'Files and commands', local: true };

/** chatTools.get / chatTools.set: the connected apps and whether this chat may use each. */
export function chatToolsView(sources: readonly ToolSource[], off: ReadonlySet<string>): ChatToolsResponse {
  return {
    tools: sources.slice(0, CHAT_TOOLS_MAX).map((s) => ({ id: s.id.slice(0, 200), name: (s.name || s.id).slice(0, 200), local: s.local, on: !off.has(s.id) })),
  };
}

export interface ChatToolsForIpc {
  get(threadId: string | null): ChatToolsResponse;
  set(threadId: string, off: readonly string[]): ChatToolsResponse;
}

export interface ChatToolsDeps {
  readonly sources: () => readonly ToolSource[];
  readonly choices: ChatToolChoices;
  /** Whether a model of the chat takes files and commands from Majarra. */
  readonly workspaceIn: (threadId: string) => boolean;
}

export function createChatTools({ sources, choices, workspaceIn }: ChatToolsDeps): ChatToolsForIpc {
  const list = (threadId: string | null): readonly ToolSource[] => {
    const own = threadId !== null && workspaceIn(threadId) ? [WORKSPACE] : [];
    try {
      return [...own, ...sources()];
    } catch {
      return own;
    }
  };
  return {
    get: (threadId) => chatToolsView(list(threadId), threadId === null ? new Set() : choices.off(threadId)),
    set: (threadId, off) => {
      const known = new Set(list(threadId).map((s) => s.id));
      choices.set(threadId, [...new Set(off)].filter((id) => known.has(id)));
      return chatToolsView(list(threadId), choices.off(threadId));
    },
  };
}
