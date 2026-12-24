import { randomUUID } from 'node:crypto';
import {
  ATTACH_FILE_BYTES_MAX,
  ATTACH_NAME_MAX,
  ATTACH_TEXT_MAX,
  documentFormatOf,
  type AttachedFile,
  type AttachKind,
  type AttachRefusal,
} from '@majarra/shared';
import { inspectDocument } from '../documents/inspect.js';
import { PICTURE_BYTES_MAX, PICTURE_MIME } from '../engines/pictures.js';
import type { EnginePicture } from '../engines/types.js';
import type { UntrustedContext } from '../orchestrator/orchestrator.js';

/**
 * P12-O3: files the person attached, kept in memory until the message that carries them is sent:
 * the text of a file, the bytes of a picture, never the path. Word, Excel, PowerPoint and PDF files
 * give their words; other files are read as UTF-8 text, and anything that is not text is refused.
 */

/** Files kept at once; the oldest goes first. */
export const ATTACH_KEEP_MAX = 20;
/** An attached file not sent within this long is forgotten. */
export const ATTACH_KEEP_MS = 60 * 60 * 1000;

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'jsonl', 'log', 'xml', 'html', 'htm', 'yaml', 'yml',
  'ini', 'toml', 'sql', 'srt', 'vtt', 'rtf', 'tex',
  'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'cs', 'c', 'h', 'cpp', 'hpp',
  'php', 'swift', 'sh', 'ps1', 'bat', 'css', 'scss',
]);

export class AttachmentNotFoundError extends Error {
  constructor() {
    super('An attached file is no longer kept');
    this.name = 'AttachmentNotFoundError';
  }
}

const extensionOf = (name: string): string => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
};

/** A file's name without folders or control characters, within the limit. */
export function attachmentName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  let clean = '';
  for (const ch of base) {
    const code = ch.codePointAt(0) ?? 0;
    clean += code < 0x20 || code === 0x7f ? ' ' : ch;
  }
  return clean.trim().slice(0, ATTACH_NAME_MAX) || 'file';
}

/** The words in a file, or why it cannot be read as text. */
export function readAttachmentText(name: string, bytes: Uint8Array): { ok: true; text: string } | { ok: false; reason: 'too_large' | 'not_text' | 'unreadable' } {
  if (bytes.byteLength > ATTACH_FILE_BYTES_MAX) return { ok: false, reason: 'too_large' };
  const ext = extensionOf(name);
  const format = documentFormatOf(name) ?? (ext === 'xlsx' || ext === 'xlsm' ? ext : null);
  if (format) {
    const read = inspectDocument(bytes, format);
    return read.ok ? { ok: true, text: read.text } : { ok: false, reason: 'unreadable' };
  }
  if (ext !== '' && !TEXT_EXTENSIONS.has(ext)) return { ok: false, reason: 'not_text' };
  if (bytes.includes(0)) return { ok: false, reason: 'not_text' };
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { ok: true, text: text.startsWith('﻿') ? text.slice(1) : text };
  } catch {
    return { ok: false, reason: 'not_text' };
  }
}

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp']);

/** True for a file name an image would have. */
export const isImageName = (name: string): boolean => IMAGE_EXTENSIONS.has(extensionOf(name));

/** The image format its first bytes show, or null when they are not an image's. */
export function imageFormatOf(bytes: Uint8Array): 'PNG' | 'JPEG' | 'GIF' | 'WebP' | null {
  const at = (i: number) => bytes[i] ?? -1;
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (at(0) === 0x89 && ascii(1, 4) === 'PNG') return 'PNG';
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return 'JPEG';
  if (ascii(0, 4) === 'GIF8') return 'GIF';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'WebP';
  return null;
}

/** A size in plain units: 12 B, 2 KB, 4.8 MB. */
export function sizeWords(bytes: number): string {
  const one = (n: number) => String(Math.round(n * 10) / 10);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${one(bytes / 1024)} KB`;
  return `${one(bytes / (1024 * 1024))} MB`;
}

/** One entry of an attached folder: its path from the folder's parent, size, and bytes when read. */
export interface FolderEntry {
  readonly path: string;
  readonly size: number;
  readonly bytes?: Uint8Array | undefined;
}

/** Entries listed by name; past it the list says how many more. */
export const FOLDER_LIST_MAX = 300;

const KIND_WORDS: Readonly<Record<AttachKind, { label: string; one: string }>> = Object.freeze({
  file: { label: 'File', one: 'a file' },
  folder: { label: 'Folder', one: 'a folder' },
  page: { label: 'Page', one: 'a page' },
  repo: { label: 'Repository', one: 'a repository' },
  image: { label: 'Image', one: 'an image' },
});

interface Kept {
  readonly name: string;
  readonly text: string;
  readonly at: number;
  readonly kind: AttachKind;
  /** The picture for the model, and the words that stand for it when it goes along. */
  readonly picture?: { readonly image: EnginePicture; readonly text: string };
}

export class AttachmentStore {
  readonly #kept = new Map<string, Kept>();
  readonly #now: () => number;

  constructor(options: { now?: () => number } = {}) {
    this.#now = options.now ?? Date.now;
  }

  /**
   * Keep one file's text; answers its id and name, or why it was refused. An image is kept as its
   * details (`size` is its pixels, when main could read them) and as a picture for the model:
   * `sent`, main's smaller copy, else the file itself. One too big for a model is kept as its
   * name and details only.
   */
  add(rawName: string, bytes: Uint8Array, size?: { width: number; height: number }, sent: Uint8Array = bytes): { file: AttachedFile } | { refused: AttachRefusal } {
    const name = attachmentName(rawName);
    if (isImageName(name)) {
      if (bytes.byteLength > ATTACH_FILE_BYTES_MAX) return { refused: { name, reason: 'too_large' } };
      const format = imageFormatOf(bytes);
      if (!format) return { refused: { name, reason: 'unreadable' } };
      const pixels = size && size.width > 0 && size.height > 0 ? `, ${size.width}×${size.height} pixels` : '';
      const details = `${format}, ${sizeWords(bytes.byteLength)}${pixels}.`;
      const text = `[${details} The person attached this image; only its name and these details reach you here, so ask what it shows if that matters.]`;
      const sentFormat = imageFormatOf(sent);
      const fits = sentFormat !== null && sent.byteLength <= PICTURE_BYTES_MAX;
      return this.#keep(name, text, 'image', bytes.byteLength, fits ? { image: { data: sent, mimeType: PICTURE_MIME[sentFormat], name }, text: `[${details}]` } : undefined);
    }
    const read = readAttachmentText(name, bytes);
    if (!read.ok) return { refused: { name, reason: read.reason } };
    return this.#keep(name, read.text, 'file', bytes.byteLength);
  }

  /**
   * Keep a folder as one item: every entry listed (up to FOLDER_LIST_MAX) with its size, then the
   * text of the entries that came with bytes and read as text, within ATTACH_TEXT_MAX. A folder
   * holding `.git` is a repository; what is inside `.git` is never listed or read.
   */
  addFolder(rawName: string, entries: readonly FolderEntry[]): { file: AttachedFile } | { refused: AttachRefusal } {
    const name = attachmentName(rawName);
    const isGit = (path: string) => path.split('/').includes('.git');
    const repo = entries.some((e) => isGit(e.path));
    const shown = entries.filter((e) => !isGit(e.path));
    if (shown.length === 0) return { refused: { name, reason: 'empty' } };
    const kind: AttachKind = repo ? 'repo' : 'folder';
    const lines = shown.slice(0, FOLDER_LIST_MAX).map((e) => `- ${e.path} (${sizeWords(e.size)})`);
    if (shown.length > FOLDER_LIST_MAX) lines.push(`- …and ${shown.length - FOLDER_LIST_MAX} more`);
    let text = `${shown.length} files:\n${lines.join('\n')}`;
    for (const entry of shown) {
      if (text.length > ATTACH_TEXT_MAX) break;
      if (!entry.bytes || isImageName(entry.path)) continue;
      const read = readAttachmentText(entry.path, entry.bytes);
      if (read.ok) text += `\n\nFile: ${entry.path}\n${read.text}`;
    }
    return this.#keep(name, text, kind);
  }

  /** Keep words that came as text, not from a file: a long paste, or another chat. */
  addText(rawName: string, text: string): { file: AttachedFile } {
    return this.#keep(attachmentName(rawName), text, 'file', Buffer.byteLength(text));
  }

  /** Keep a page or a repository main read from an address, already as text. */
  addPage(rawName: string, text: string, kind: 'page' | 'repo'): { file: AttachedFile } | { refused: AttachRefusal } {
    // An address keeps its slashes: only control characters go.
    const name = [...rawName].map((ch) => ((ch.codePointAt(0) ?? 0) < 0x20 || ch === '\u007f' ? ' ' : ch)).join('').trim().slice(0, ATTACH_NAME_MAX);
    return this.#keep(name || 'page', text, kind);
  }

  #keep(name: string, text: string, kind: AttachKind, size?: number, picture?: Kept['picture']): { file: AttachedFile } {
    this.#sweep();
    while (this.#kept.size >= ATTACH_KEEP_MAX) {
      const oldest = this.#kept.keys().next().value;
      if (oldest === undefined) break;
      this.#kept.delete(oldest);
    }
    const id = randomUUID();
    const cut = text.length > ATTACH_TEXT_MAX;
    this.#kept.set(id, { name, text: cut ? text.slice(0, ATTACH_TEXT_MAX) : text, at: this.#now(), kind, ...(picture && { picture }) });
    return { file: { id, name, ...(cut && { cut: true as const }), ...(kind !== 'file' && { kind }), ...(size !== undefined && { size }) } };
  }

  /** The note that a file over the size limit was refused before it was read. */
  tooLarge(rawName: string): { refused: AttachRefusal } {
    return { refused: { name: attachmentName(rawName), reason: 'too_large' } };
  }

  /**
   * The files as one piece of outside text. Every id must still be kept, else it throws. All
   * files share ATTACH_TEXT_MAX; a file cut to fit ends with an ellipsis. They stay kept until
   * forget: a message refused (busy, over budget) can be sent again with the same files.
   * `withPictures`: `pictures` goes along, so an image it holds is not said to be out of sight.
   */
  read(ids: readonly string[], withPictures = false): UntrustedContext {
    const kept = this.#files(ids);
    const share = Math.floor(ATTACH_TEXT_MAX / kept.length);
    const parts = kept.map((f) => {
      const whole = withPictures ? (f.picture?.text ?? f.text) : f.text;
      const text = whole.length > share ? `${whole.slice(0, share)}…` : whole;
      return `${KIND_WORDS[f.kind].label}: ${f.name}\n${text}`;
    });
    const first = kept[0] as Kept;
    const source =
      kept.length === 1
        ? `${KIND_WORDS[first.kind].one} the person attached`
        : `${kept.length} ${kept.every((f) => f.kind === 'file') ? 'files' : 'items'} the person attached`;
    return { source, text: parts.join('\n\n') };
  }

  /** The attached images as pictures for a model, in order. Every id must still be kept, else it throws. */
  pictures(ids: readonly string[]): EnginePicture[] {
    return this.#files(ids).flatMap((f) => (f.picture ? [f.picture.image] : []));
  }

  #files(ids: readonly string[]): Kept[] {
    this.#sweep();
    const files = [...new Set(ids)].map((id) => this.#kept.get(id));
    if (files.length === 0 || files.some((f) => f === undefined)) throw new AttachmentNotFoundError();
    return files as Kept[];
  }

  /** Forget files once the message that carries them is sent. */
  forget(ids: readonly string[]): void {
    for (const id of ids) this.#kept.delete(id);
  }

  #sweep(): void {
    const now = this.#now();
    for (const [id, f] of this.#kept) if (now - f.at > ATTACH_KEEP_MS) this.#kept.delete(id);
  }
}
