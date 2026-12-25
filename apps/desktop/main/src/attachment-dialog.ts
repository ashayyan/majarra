import { randomUUID } from 'node:crypto';
import { readdir, readFile as readFileAsync, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  ATTACH_DROP_BYTES_MAX,
  ATTACH_FILE_BYTES_MAX,
  ATTACH_FILES_MAX,
  ATTACH_NAME_MAX,
  ATTACH_THUMB_MAX,
  ATTACH_THUMB_PATTERN,
  type AttachDropEntry,
  type AttachedFile,
  type AttachPickResponse,
  type AttachRefusal,
  type ChatEssentialsResponses,
} from '@majarra/shared';
import {
  AttachmentNotFoundError,
  createPathGuard,
  createWorkspaceGuard,
  isImageName,
  OTHER_CHATS,
  type AttachmentStore,
  type AttachUrlRead,
  type FolderEntry,
} from '@majarra/core';

/**
 * P12-O3: main's own open dialog for files to attach to a message. The renderer never names a
 * path: main asks, reads the files the person picked, and keeps only their text in the store.
 * A file over the size limit is refused before it is read; past ATTACH_FILES_MAX are left out.
 *
 * Composer audit: the same dialog picks one folder (a listing plus the text of its readable files,
 * a repository when it holds .git), images are kept named with a thumbnail main makes, an address
 * is read by main as outside text, and what the person drops or pastes on the box comes here as
 * bytes the renderer already holds (never a path).
 */

/** Entries a folder walk lists at most. */
export const FOLDER_WALK_MAX = 500;
/** Levels below the picked folder walked. */
export const FOLDER_DEPTH_MAX = 8;
/** A folder's file is read for its text only up to this size. */
export const FOLDER_FILE_READ_MAX = 1024 * 1024;
/** All of one folder's files read, in bytes. */
export const FOLDER_READ_TOTAL_MAX = 4 * 1024 * 1024;
/** Folders never walked: installed packages and build output say little and are large. */
const SKIPPED_DIRS = new Set(['node_modules', '.venv', 'venv', '__pycache__', 'dist', 'build', '.next', 'target']);

export interface AttachDialogOptions {
  title: string;
  buttonLabel: string;
  defaultPath: string;
  properties: ['openFile', 'multiSelections'] | ['openDirectory'];
}

export interface AttachDialogAnswer {
  canceled: boolean;
  filePaths: string[];
}

/** An image's thumbnail as a data address, its pixel size and the copy a model gets, or null when it is not one main can read. */
export type MakeThumbnail = (bytes: Uint8Array) => { dataUrl: string; width: number; height: number; sent?: Uint8Array } | null;

export interface WalkedEntry {
  /** From the picked folder, with forward slashes. */
  readonly rel: string;
  readonly abs: string;
  readonly size: number;
}

export interface AttachmentPickerDeps {
  showOpenDialog: (options: AttachDialogOptions) => Promise<AttachDialogAnswer>;
  fileSize: (filePath: string) => Promise<number>;
  readFile: (filePath: string) => Promise<Uint8Array>;
  store: Pick<AttachmentStore, 'add' | 'tooLarge' | 'addFolder'>;
  defaultDir: () => string;
  /** Electron's nativeImage in the app. Without it an image has no thumbnail. */
  thumbnail?: MakeThumbnail;
  /** The composer's file viewer: where a kept file came from, so its chip can open it. */
  remember?: (attachmentId: string, source: { path: string } | { name: string; bytes: Uint8Array }) => void;
}

const WORDS = Object.freeze({ title: 'Attach files', folder: 'Attach a folder', button: 'Attach' });

/**
 * The files under `root`, breadth first, at most FOLDER_WALK_MAX, FOLDER_DEPTH_MAX levels down.
 * Links are not followed. `.git` is listed as one entry (its mark) and never walked. Folders in
 * `root` itself named in `without` are left out.
 */
export async function walkFolder(root: string, max: number = FOLDER_WALK_MAX, without?: ReadonlySet<string>): Promise<WalkedEntry[]> {
  const out: WalkedEntry[] = [];
  const queue: { dir: string; rel: string; depth: number }[] = [{ dir: root, rel: '', depth: 0 }];
  for (let next = queue.shift(); next && out.length < max; next = queue.shift()) {
    const { dir, rel, depth } = next;
    let items;
    try {
      items = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    items.sort((a, b) => a.name.localeCompare(b.name));
    for (const item of items) {
      if (out.length >= max) break;
      const abs = path.join(dir, item.name);
      const itemRel = rel === '' ? item.name : `${rel}/${item.name}`;
      if (item.name === '.git') {
        out.push({ rel: itemRel, abs, size: 0 });
      } else if (item.isDirectory()) {
        if (depth === 0 && without?.has(item.name.toLowerCase())) continue;
        if (!SKIPPED_DIRS.has(item.name) && depth + 1 < FOLDER_DEPTH_MAX) queue.push({ dir: abs, rel: itemRel, depth: depth + 1 });
      } else if (item.isFile()) {
        try {
          out.push({ rel: itemRel, abs, size: (await stat(abs)).size });
        } catch {
          // Gone since the listing: left out.
        }
      }
    }
  }
  return out;
}

const cleanName = (raw: string): string =>
  [...raw].map((ch) => ((ch.codePointAt(0) ?? 0) < 0x20 || ch === '\u007f' ? ' ' : ch)).join('').trim().slice(0, ATTACH_NAME_MAX) || 'file';

/** Keep one file's bytes; an image with its pixel size and a thumbnail when main could make a small png or jpeg one. */
function keepOne(
  store: Pick<AttachmentStore, 'add'>,
  name: string,
  bytes: Uint8Array,
  thumbnail: MakeThumbnail | undefined,
): { file: AttachedFile } | { refused: AttachRefusal } {
  let made: ReturnType<MakeThumbnail> = null;
  if (isImageName(name) && thumbnail) {
    try {
      made = thumbnail(bytes);
    } catch {
      made = null;
    }
  }
  const kept = store.add(name, bytes, made ? { width: made.width, height: made.height } : undefined, made?.sent);
  if (!('file' in kept) || kept.file.kind !== 'image' || !made) return kept;
  if (made.dataUrl.length > ATTACH_THUMB_MAX || !ATTACH_THUMB_PATTERN.test(made.dataUrl)) return kept;
  return { file: { ...kept.file, thumb: made.dataUrl } };
}

async function keepFolder(deps: AttachmentPickerDeps, root: string): Promise<{ file: AttachedFile } | { refused: AttachRefusal }> {
  const base = cleanName(path.basename(root));
  let total = 0;
  const entries: FolderEntry[] = [];
  for (const e of await walkFolder(root)) {
    let bytes: Uint8Array | undefined;
    const inGit = e.rel === '.git' || e.rel.startsWith('.git/');
    if (!inGit && !isImageName(e.rel) && e.size <= FOLDER_FILE_READ_MAX && total + e.size <= FOLDER_READ_TOTAL_MAX) {
      try {
        bytes = await readFileAsync(e.abs);
        total += bytes.byteLength;
      } catch {
        bytes = undefined;
      }
    }
    entries.push({ path: `${base}/${e.rel}`, size: e.size, bytes });
  }
  return deps.store.addFolder(base, entries);
}

export function createAttachmentPicker(deps: AttachmentPickerDeps): (request?: { folder?: true }) => Promise<AttachPickResponse> {
  return async (request = {}) => {
    const folder = request.folder === true;
    const answer = await deps.showOpenDialog({
      title: folder ? WORDS.folder : WORDS.title,
      buttonLabel: WORDS.button,
      defaultPath: deps.defaultDir(),
      properties: folder ? ['openDirectory'] : ['openFile', 'multiSelections'],
    });
    const result: AttachPickResponse = { files: [], refused: [] };
    if (answer.canceled) return result;
    if (folder) {
      const root = answer.filePaths[0];
      if (root === undefined) return result;
      const kept = await keepFolder(deps, root);
      if ('file' in kept) result.files.push(kept.file);
      else result.refused.push(kept.refused);
      return result;
    }
    for (const filePath of answer.filePaths.slice(0, ATTACH_FILES_MAX)) {
      let kept;
      try {
        kept =
          (await deps.fileSize(filePath)) > ATTACH_FILE_BYTES_MAX
            ? deps.store.tooLarge(filePath)
            : keepOne(deps.store, filePath, await deps.readFile(filePath), deps.thumbnail);
      } catch {
        // A file gone or locked since the dialog: named, with nothing read.
        kept = { refused: { ...deps.store.tooLarge(filePath).refused, reason: 'unreadable' as const } };
      }
      if ('file' in kept && kept.file.kind !== 'image') deps.remember?.(kept.file.id, { path: filePath });
      if ('file' in kept) result.files.push(kept.file);
      else result.refused.push(kept.refused);
    }
    return result;
  };
}

/**
 * What the person dropped or pasted on the message box. A path with a folder in it belongs to the
 * dropped folder named by its first part, kept as one item; others are files kept one by one. Bytes
 * past ATTACH_DROP_BYTES_MAX in all are not used: those entries are only listed by name.
 */
export function createDropAttacher(deps: {
  store: Pick<AttachmentStore, 'add' | 'addFolder'>;
  thumbnail?: MakeThumbnail;
  remember?: AttachmentPickerDeps['remember'];
}) {
  return async (entries: readonly AttachDropEntry[]): Promise<AttachPickResponse> => {
    let total = 0;
    const groups = new Map<string, FolderEntry[]>();
    for (const e of entries) {
      let bytes = e.bytes;
      if (bytes && (bytes.byteLength > ATTACH_FILE_BYTES_MAX || total + bytes.byteLength > ATTACH_DROP_BYTES_MAX)) bytes = undefined;
      if (bytes) total += bytes.byteLength;
      const slash = e.path.indexOf('/');
      // A loose file keys on its own path, marked so it cannot clash with a folder's name.
      const key = slash < 0 ? `\u0000${e.path}` : e.path.slice(0, slash);
      const group = groups.get(key) ?? [];
      group.push({ path: e.path, size: e.size, bytes });
      groups.set(key, group);
    }
    const result: AttachPickResponse = { files: [], refused: [] };
    for (const [key, group] of [...groups].slice(0, ATTACH_FILES_MAX)) {
      let kept: { file: AttachedFile } | { refused: AttachRefusal };
      const one = group[0];
      if (key.startsWith('\u0000') && one) {
        kept = one.bytes
          ? keepOne(deps.store, one.path, one.bytes, deps.thumbnail)
          : { refused: { name: cleanName(one.path), reason: one.size > ATTACH_FILE_BYTES_MAX ? 'too_large' : 'unreadable' } };
        if ('file' in kept && kept.file.kind !== 'image' && one.bytes) deps.remember?.(kept.file.id, { name: one.path, bytes: one.bytes });
      } else {
        kept = deps.store.addFolder(key, group);
      }
      if ('file' in kept) result.files.push(kept.file);
      else result.refused.push(kept.refused);
    }
    return result;
  };
}

/** Files looked through for one search. */
const FIND_WALK_MAX = 5_000;
/** Files one search answers. */
const FIND_SHOWN_MAX = 30;
/** Files whose id is remembered; the oldest goes first. */
const FIND_KEEP_MAX = 1_000;

export interface FileFinderDeps {
  readonly store: Pick<AttachmentStore, 'add' | 'tooLarge'>;
  /** Where a chat works on this PC: a folder of its `own` (its git copy), or the one it shares with other chats. Null: not on this PC. */
  readonly folderFor: (threadId: string) => { readonly dir: string; readonly own: boolean } | null;
  readonly thumbnail?: MakeThumbnail;
  readonly remember?: AttachmentPickerDeps['remember'];
}

/**
 * `@` in the message box: files of the folder the chat works in, by name. The window gets an id and
 * the name from the folder; where the file is stays here. What an id leads to is looked up again
 * when it is attached, so a file replaced by a link to somewhere else is refused.
 */
export function createFileFinder(deps: FileFinderDeps) {
  const found = new Map<string, { readonly threadId: string; readonly dir: string; readonly rel: string }>();
  const ids = new Map<string, string>();

  const idOf = (threadId: string, dir: string, rel: string): string => {
    const key = [threadId, dir, rel].join('\0');
    const known = ids.get(key);
    if (known !== undefined) return known;
    for (const [oldest, id] of ids) {
      if (ids.size < FIND_KEEP_MAX) break;
      ids.delete(oldest);
      found.delete(id);
    }
    const id = randomUUID();
    ids.set(key, id);
    found.set(id, { threadId, dir, rel });
    return id;
  };

  return {
    async find({ threadId, query }: { threadId: string; query: string }): Promise<ChatEssentialsResponses['attach.find']> {
      const folder = deps.folderFor(threadId);
      if (!folder) return { files: [] };
      const words = query.toLowerCase().split(/\s+/).filter((w) => w !== '');
      const rank = (rel: string): number => {
        const name = path.posix.basename(rel).toLowerCase();
        if (words.some((w) => !name.includes(w))) return 2;
        return name.startsWith(words[0] ?? '') ? 0 : 1;
      };
      const files = (await walkFolder(folder.dir, FIND_WALK_MAX, folder.own ? undefined : OTHER_CHATS))
        .map((e) => e.rel)
        .filter((rel) => path.posix.basename(rel) !== '.git' && words.every((w) => rel.toLowerCase().includes(w)))
        .sort((a, b) => rank(a) - rank(b))
        .slice(0, FIND_SHOWN_MAX);
      return { files: files.map((rel) => ({ ref: idOf(threadId, folder.dir, rel), name: rel })) };
    },

    /** Throws AttachmentNotFoundError for an id this chat was not given. */
    async attach({ threadId, ref }: { threadId: string; ref: string }): Promise<AttachPickResponse> {
      const file = found.get(ref);
      if (file?.threadId !== threadId) throw new AttachmentNotFoundError();
      const name = path.posix.basename(file.rel);
      const refused = { files: [], refused: [{ name: cleanName(name), reason: 'unreadable' as const }] };
      const folder = deps.folderFor(threadId);
      if (folder?.dir !== file.dir) return refused;
      const guard = folder.own ? createPathGuard(folder.dir) : createWorkspaceGuard(folder.dir);
      try {
        const place = await guard.place(file.rel);
        if (!place.ok || !place.path.inside || !place.path.exists) return refused;
        const { real } = place.path;
        if ((await stat(real)).size > ATTACH_FILE_BYTES_MAX) return { files: [], refused: [deps.store.tooLarge(name).refused] };
        const bytes = await readFileAsync(real);
        if (!(await guard.still(place.path))) return refused;
        const kept = keepOne(deps.store, name, bytes, deps.thumbnail);
        if (!('file' in kept)) return { files: [], refused: [kept.refused] };
        if (kept.file.kind !== 'image') deps.remember?.(kept.file.id, { path: real });
        return { files: [kept.file], refused: [] };
      } catch {
        return refused;
      }
    },
  };
}

/** An address the person attached: main reads it (core's readAttachUrl) and keeps the text. */
export function createUrlAttacher(deps: { store: Pick<AttachmentStore, 'addPage'>; read: (url: string) => Promise<AttachUrlRead> }) {
  return async (url: string): Promise<AttachPickResponse> => {
    const read = await deps.read(url);
    if (!read.ok) return { files: [], refused: [{ name: cleanName(url), reason: read.reason }] };
    const kept = deps.store.addPage(read.name, read.text, read.kind);
    return 'file' in kept ? { files: [kept.file], refused: [] } : { files: [], refused: [kept.refused] };
  };
}
