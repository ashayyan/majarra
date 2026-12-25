import type { MajarraBridge } from '../bridge';

/**
 * P12-O3: files attached to a message. Main opens its own dialog and keeps the files' text; the
 * renderer only holds an id and a name, never a path. The text reaches the bot as outside text,
 * quoted and marked as data.
 */

export const ATTACH_FILES_MAX = 5;
const NAME_MAX = 255;
const REASONS = ['too_large', 'not_text', 'unreadable', 'not_public', 'unreachable', 'empty'] as const;
const KINDS = ['file', 'folder', 'page', 'repo', 'image'] as const;
export type AttachKindView = (typeof KINDS)[number];
const THUMB = /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;
const THUMB_MAX = 96_000;

export interface AttachedFileView {
  id: string;
  name: string;
  /** Only the start of the file is read. */
  cut?: true;
  /** Left out for a plain file. */
  kind?: Exclude<AttachKindView, 'file'>;
  /** An image's thumbnail main made: a small png or jpeg data address, never the image. */
  thumb?: string;
  /** Its size in bytes, when main said. */
  size?: number;
}

export interface AttachRefusalView {
  name: string;
  reason: (typeof REASONS)[number];
}

export type AttachPicked = { ok: true; files: AttachedFileView[]; refused: AttachRefusalView[] } | { ok: false; /** Main's reason, where it gave one. */ code?: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isName = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= NAME_MAX;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readFile(v: unknown): AttachedFileView[] {
  if (!isRecord(v) || typeof v.id !== 'string' || !UUID.test(v.id) || !isName(v.name)) return [];
  const kind = KINDS.find((k) => k === v.kind && k !== 'file') as AttachedFileView['kind'];
  const thumb = kind === 'image' && typeof v.thumb === 'string' && v.thumb.length <= THUMB_MAX && THUMB.test(v.thumb) ? v.thumb : undefined;
  const size = typeof v.size === 'number' && Number.isInteger(v.size) && v.size >= 0 ? v.size : undefined;
  return [{ id: v.id, name: v.name, ...(v.cut === true && { cut: true as const }), ...(kind && { kind }), ...(thumb && { thumb }), ...(size !== undefined && { size }) }];
}

function readRefusal(v: unknown): AttachRefusalView[] {
  if (!isRecord(v) || !isName(v.name)) return [];
  const reason = REASONS.find((r) => r === v.reason);
  return reason ? [{ name: v.name, reason }] : [];
}

/**
 * attach.pick: the files the person picked, or { ok: false } when main could not ask. From the ask
 * bar (P12-O3b), askBar.attach: the same dialog, shown over the bar so the bar stays open.
 */
export async function pickAttachments(bridge: MajarraBridge, from: 'composer' | 'askBar' | 'folder' = 'composer'): Promise<AttachPicked> {
  return readPicked(() =>
    from === 'askBar'
      ? bridge.invoke('askBar.attach', {})
      : bridge.invoke('attach.pick', from === 'folder' ? { folder: true } : {}),
  );
}

/** Composer audit: attach.url, a public https page or a GitHub repository main reads. */
export async function attachUrl(bridge: MajarraBridge, url: string): Promise<AttachPicked> {
  return readPicked(() => bridge.invoke('attach.url', { url }));
}

/** Composer audit: attach.drop, what the person dropped or pasted on the box. */
export async function attachDropped(bridge: MajarraBridge, entries: DropEntry[]): Promise<AttachPicked> {
  if (entries.length === 0) return { ok: true, files: [], refused: [] };
  return readPicked(() => bridge.invoke('attach.drop', { entries }));
}

/** What main says of things to attach: those it took, and those it did not with why. */
export async function readPicked(ask: () => Promise<unknown>): Promise<AttachPicked> {
  let answer: unknown;
  try {
    answer = await ask();
  } catch {
    return { ok: false };
  }
  if (!isRecord(answer)) return { ok: false };
  if (answer.ok !== true) return isRecord(answer.error) && typeof answer.error.code === 'string' ? { ok: false, code: answer.error.code } : { ok: false };
  if (!isRecord(answer.data)) return { ok: false };
  const { files, refused } = answer.data;
  if (!Array.isArray(files) || !Array.isArray(refused)) return { ok: false };
  return {
    ok: true,
    files: files.flatMap(readFile).slice(0, ATTACH_FILES_MAX),
    refused: refused.flatMap(readRefusal).slice(0, ATTACH_FILES_MAX),
  };
}

/** Add newly picked files to those already attached, without repeats, up to the limit. */
export function addAttached(kept: readonly AttachedFileView[], picked: readonly AttachedFileView[]): AttachedFileView[] {
  const ids = new Set(kept.map((f) => f.id));
  return [...kept, ...picked.filter((f) => !ids.has(f.id))].slice(0, ATTACH_FILES_MAX);
}

/** What the box hands main for a drop or a paste: a path as dropped, a size, bytes when read. */
export interface DropEntry {
  path: string;
  size: number;
  bytes?: Uint8Array;
}

/** Entries one drop sends at most; a folder's files past it are left out. */
export const DROP_ENTRIES_MAX = 500;
/** A file inside a dropped folder is read only up to this size; past it, only its name and size go. */
export const DROP_FOLDER_FILE_MAX = 1024 * 1024;
/** A loose file over this is sent by name and size only, and main names it too large. */
export const DROP_FILE_MAX = 20 * 1024 * 1024;
/** Bytes one drop reads in all. */
export const DROP_BYTES_MAX = 32 * 1024 * 1024;
/** Longest path sent; deeper ones are left out (main takes up to 1024). */
const DROP_PATH_MAX = 1000;
const SKIPPED_DIRS = new Set(['node_modules', '.venv', 'venv', '__pycache__', 'dist', 'build', '.next', 'target']);
const IMAGE_NAME = /\.(png|jpe?g|gif|webp)$/i;

/** A name safe as one part of a drop path: no slashes, no dots-only, no control characters. */
const part = (name: string): string => {
  let clean = '';
  for (const ch of name) {
    const code = ch.codePointAt(0) ?? 0;
    clean += code < 0x20 || code === 0x7f || ch === '/' || ch === '\\' ? '_' : ch;
  }
  clean = clean.trim().slice(0, 200);
  return clean === '' || clean === '.' || clean === '..' ? 'file' : clean;
};

async function bytesOf(file: Blob): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === 'function') return new Uint8Array(await file.arrayBuffer());
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error('read'));
    reader.readAsArrayBuffer(file);
  });
}

/** Minimal shapes of Chromium's file system entries (webkitGetAsEntry). */
interface EntryLike {
  readonly isFile: boolean;
  readonly isDirectory: boolean;
  readonly name: string;
  file?: (ok: (f: File) => void, fail: (e: unknown) => void) => void;
  createReader?: () => { readEntries: (ok: (list: EntryLike[]) => void, fail: (e: unknown) => void) => void };
}

/**
 * The entries for what the person dropped or pasted: loose files read whole (up to DROP_FILE_MAX),
 * folders walked breadth first with their text-sized files read and the rest named; `.git` kept as
 * one mark (so main knows a repository) and never read; installed packages and build folders left
 * out. Only what the person dropped is read, through the browser's own file access.
 */
export async function dropEntries(data: Pick<DataTransfer, 'files'> & { items?: DataTransfer['items'] }): Promise<DropEntry[]> {
  const out: DropEntry[] = [];
  let total = 0;
  const take = async (file: File, path: string, cap: number) => {
    if (out.length >= DROP_ENTRIES_MAX || path.length > DROP_PATH_MAX) return;
    const fits = file.size <= cap && total + file.size <= DROP_BYTES_MAX && !(cap === DROP_FOLDER_FILE_MAX && IMAGE_NAME.test(path));
    let bytes: Uint8Array | undefined;
    if (fits) {
      try {
        bytes = await bytesOf(file);
        total += bytes.byteLength;
      } catch {
        bytes = undefined;
      }
    }
    out.push({ path, size: file.size, ...(bytes && { bytes }) });
  };
  const roots: EntryLike[] = [];
  const items = data.items ? [...data.items] : [];
  for (const item of items) {
    const entry = (item as DataTransferItem & { webkitGetAsEntry?: () => EntryLike | null }).webkitGetAsEntry?.();
    if (entry) roots.push(entry);
  }
  if (roots.length === 0) {
    for (const file of [...data.files]) await take(file, part(file.name), DROP_FILE_MAX);
    return out;
  }
  const fileOf = (entry: EntryLike) => new Promise<File>((ok, fail) => entry.file?.(ok, fail) ?? fail(new Error('no file')));
  const listOf = async (entry: EntryLike): Promise<EntryLike[]> => {
    const reader = entry.createReader?.();
    if (!reader) return [];
    const all: EntryLike[] = [];
    for (;;) {
      const batch = await new Promise<EntryLike[]>((ok, fail) => reader.readEntries(ok, fail)).catch(() => []);
      if (batch.length === 0) return all;
      all.push(...batch);
      if (all.length > DROP_ENTRIES_MAX) return all;
    }
  };
  const queue: { entry: EntryLike; path: string; depth: number }[] = [];
  for (const root of roots) {
    if (root.isFile) {
      const file = await fileOf(root).catch(() => null);
      if (file) await take(file, part(root.name), DROP_FILE_MAX);
    } else if (root.isDirectory) queue.push({ entry: root, path: part(root.name), depth: 0 });
  }
  for (let next = queue.shift(); next && out.length < DROP_ENTRIES_MAX; next = queue.shift()) {
    const children = (await listOf(next.entry)).sort((a, b) => a.name.localeCompare(b.name));
    for (const child of children) {
      if (out.length >= DROP_ENTRIES_MAX) break;
      const path = `${next.path}/${part(child.name)}`;
      if (path.length > DROP_PATH_MAX) continue;
      if (child.name === '.git') out.push({ path, size: 0 });
      else if (child.isDirectory) {
        if (!SKIPPED_DIRS.has(child.name) && next.depth < 7) queue.push({ entry: child, path, depth: next.depth + 1 });
      } else if (child.isFile) {
        const file = await fileOf(child).catch(() => null);
        if (file) await take(file, path, DROP_FOLDER_FILE_MAX);
      }
    }
  }
  return out;
}
