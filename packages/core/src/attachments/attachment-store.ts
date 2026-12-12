import { randomUUID } from 'node:crypto';
import {
  ATTACH_FILE_BYTES_MAX,
  ATTACH_NAME_MAX,
  ATTACH_TEXT_MAX,
  documentFormatOf,
  type AttachedFile,
  type AttachRefusal,
} from '@majarra/shared';
import { inspectDocument } from '../documents/inspect.js';
import type { UntrustedContext } from '../orchestrator/orchestrator.js';

/**
 * P12-O3: files the person attached, kept as text in memory until the message that carries them
 * is sent. Only the text is kept, never the path. Word, PowerPoint and PDF files give their words;
 * other files are read as UTF-8 text, and anything that is not text is refused.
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
export function readAttachmentText(name: string, bytes: Uint8Array): { ok: true; text: string } | { ok: false; reason: AttachRefusal['reason'] } {
  if (bytes.byteLength > ATTACH_FILE_BYTES_MAX) return { ok: false, reason: 'too_large' };
  const format = documentFormatOf(name);
  if (format) {
    const read = inspectDocument(bytes, format);
    return read.ok ? { ok: true, text: read.text } : { ok: false, reason: 'unreadable' };
  }
  const ext = extensionOf(name);
  if (ext !== '' && !TEXT_EXTENSIONS.has(ext)) return { ok: false, reason: 'not_text' };
  if (bytes.includes(0)) return { ok: false, reason: 'not_text' };
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { ok: true, text: text.startsWith('﻿') ? text.slice(1) : text };
  } catch {
    return { ok: false, reason: 'not_text' };
  }
}

interface Kept {
  readonly name: string;
  readonly text: string;
  readonly at: number;
}

export class AttachmentStore {
  readonly #kept = new Map<string, Kept>();
  readonly #now: () => number;

  constructor(options: { now?: () => number } = {}) {
    this.#now = options.now ?? Date.now;
  }

  /** Keep one file's text; answers its id and name, or why it was refused. */
  add(rawName: string, bytes: Uint8Array): { file: AttachedFile } | { refused: AttachRefusal } {
    const name = attachmentName(rawName);
    const read = readAttachmentText(name, bytes);
    if (!read.ok) return { refused: { name, reason: read.reason } };
    this.#sweep();
    while (this.#kept.size >= ATTACH_KEEP_MAX) {
      const oldest = this.#kept.keys().next().value;
      if (oldest === undefined) break;
      this.#kept.delete(oldest);
    }
    const id = randomUUID();
    const cut = read.text.length > ATTACH_TEXT_MAX;
    this.#kept.set(id, { name, text: cut ? read.text.slice(0, ATTACH_TEXT_MAX) : read.text, at: this.#now() });
    return { file: { id, name, ...(cut && { cut: true as const }) } };
  }

  /** The note that a file over the size limit was refused before it was read. */
  tooLarge(rawName: string): { refused: AttachRefusal } {
    return { refused: { name: attachmentName(rawName), reason: 'too_large' } };
  }

  /**
   * The files as one piece of outside text. Every id must still be kept, else it throws. All
   * files share ATTACH_TEXT_MAX; a file cut to fit ends with an ellipsis. They stay kept until
   * forget: a message refused (busy, over budget) can be sent again with the same files.
   */
  read(ids: readonly string[]): UntrustedContext {
    this.#sweep();
    const files = [...new Set(ids)].map((id) => this.#kept.get(id));
    if (files.length === 0 || files.some((f) => f === undefined)) throw new AttachmentNotFoundError();
    const share = Math.floor(ATTACH_TEXT_MAX / files.length);
    const parts = (files as Kept[]).map((f) => {
      const text = f.text.length > share ? `${f.text.slice(0, share)}…` : f.text;
      return `File: ${f.name}\n${text}`;
    });
    return {
      source: files.length === 1 ? 'a file the person attached' : `${files.length} files the person attached`,
      text: parts.join('\n\n'),
    };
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
