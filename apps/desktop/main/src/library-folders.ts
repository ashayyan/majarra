import { lstat, readdir, realpath, rename } from 'node:fs/promises';
import path from 'node:path';
import { createPathGuard, type FolderStore } from '@majarra/core';
import type { FOLDER_PROBLEMS, IpcRequest, LibraryResponses } from '@majarra/shared';
import { fileViewFormatOf } from './composer.js';

/**
 * The folders the person looks through in the app: the chat's own, the bots' workspace, and the ones
 * they added. The window names a root and a path under it, and every path is judged here. Links are
 * not followed, and hidden files and other chats' copies are not shown.
 */

export type FolderProblem = (typeof FOLDER_PROBLEMS)[number];
export interface PlacedIn {
  readonly home: string;
  readonly real: string;
}
export interface LibraryFoldersDeps {
  readonly folders: FolderStore;
  /** The bots' workspace. */
  readonly workDir: string;
  /** The folder a chat works in on this PC; null for one that works on another machine. */
  readonly dirOf: (threadId: string) => string | null;
  /** Whether an open spreadsheet is this file or lies in this folder. */
  readonly inUse: (real: string) => boolean;
  /** A file or a folder has another path now. */
  readonly moved: (from: string, to: string) => Promise<void>;
  /** A file or a folder is in the bin. */
  readonly gone: (real: string) => void;
  readonly showOpenDialog: (options: { title: string; buttonLabel: string; properties: ['openDirectory'] }) => Promise<{ canceled: boolean; filePaths: string[] }>;
  readonly showItemInFolder: (real: string) => void;
  readonly trashItem: (real: string) => Promise<void>;
}
type Done = LibraryResponses['folder.act'];

const ENTRIES_MAX = 1_000;
/** The workspace and the chat's folder take the other two of 100. */
const ADDED_MAX = 98;
const WORDS = { add: 'Add a folder to look through', button: 'Add folder' };
const CHAT = /^chat:(.+)$/;
/** Folders in the workspace that hold other chats' copies and notes. */
const OTHERS = new Set(['worktrees', 'handovers']);
const BAD_NAME = /[<>:"/\\|?*\p{Cc}]|^\.|[. ]$|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/iu;

const no = (problem: FolderProblem) => ({ ok: false as const, problem });
const nameOf = (dir: string): string => path.basename(dir) || dir;
const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code;
const samePath = (a: string, b: string): boolean => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

export class LibraryFolders {
  /** The chat of the last list of roots, so that the list after a change still has its folder. */
  #threadId: string | null = null;

  constructor(private readonly deps: LibraryFoldersDeps) {}

  async roots({ threadId }: IpcRequest<'folder.roots'>): Promise<LibraryResponses['folder.roots']> {
    this.#threadId = threadId;
    const { folders, workDir, dirOf } = this.deps;
    const dir = threadId === null ? null : dirOf(threadId);
    const [work, chat] = await Promise.all([realOf(workDir), dir === null ? null : realOf(dir)]);
    return {
      roots: [
        ...(threadId !== null && chat !== null && chat !== work ? [{ id: `chat:${threadId}`, name: nameOf(chat), removable: false }] : []),
        { id: 'work', name: nameOf(workDir), removable: false },
        ...folders.list().slice(0, ADDED_MAX).map(({ id, name }) => ({ id, name, removable: true })),
      ],
    };
  }

  /** Main's own dialog picks the folder: the window never names one. */
  async add(): Promise<LibraryResponses['folder.add']> {
    const { folders, showOpenDialog } = this.deps;
    const answer = await showOpenDialog({ title: WORDS.add, buttonLabel: WORDS.button, properties: ['openDirectory'] });
    const chosen = answer.canceled ? undefined : answer.filePaths[0];
    const real = chosen === undefined ? null : await realOf(chosen);
    if (real !== null && folders.list().length < ADDED_MAX) folders.add({ name: nameOf(real), path: real });
    return this.roots({ threadId: this.#threadId });
  }

  async remove({ id }: IpcRequest<'folder.remove'>): Promise<LibraryResponses['folder.remove']> {
    this.deps.folders.remove(id);
    return this.roots({ threadId: this.#threadId });
  }

  async list({ root, path: asked }: IpcRequest<'folder.list'>): Promise<LibraryResponses['folder.list']> {
    const placed = await this.place(root, asked);
    if (typeof placed === 'string') return no(placed);
    const found = await readdir(placed.real, { withFileTypes: true }).catch(() => null);
    if (found === null) return no('unreadable');
    const top = (await this.#isWork(placed.home)) && placed.home === placed.real;
    const shown = found
      .filter((e) => (e.isDirectory() || e.isFile()) && !e.name.startsWith('.') && !(top && OTHERS.has(e.name)))
      .toSorted((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name, 'en', { numeric: true }));
    const entries = await Promise.all(
      shown.slice(0, ENTRIES_MAX).map(async (e) => {
        const folder = e.isDirectory();
        const stat = await lstat(path.join(placed.real, e.name)).catch(() => null);
        return { name: e.name, folder, bytes: folder || !stat ? null : stat.size, at: stat?.mtime.toISOString() ?? null, opens: !folder && fileViewFormatOf(e.name) !== null };
      }),
    );
    return { ok: true, entries, more: shown.length > ENTRIES_MAX };
  }

  async act(ask: IpcRequest<'folder.act'>): Promise<Done> {
    const { inUse, showItemInFolder } = this.deps;
    const placed = await this.place(ask.root, ask.path);
    if (typeof placed === 'string') return no(placed);
    const { home, real } = placed;
    if (ask.action === 'reveal') {
      showItemInFolder(real);
      return { ok: true };
    }
    if (real === home) return no('outside');
    if (inUse(real)) return no('in_use');
    return 'name' in ask ? this.#rename(real, ask.name) : this.#trash(real);
  }

  /** The real place a path under a root leads to, or why it is not shown here. */
  async place(root: string, asked: string): Promise<PlacedIn | FolderProblem> {
    const dir = this.#dirOf(root);
    const home = dir === null ? null : await realOf(dir);
    if (home === null) return 'gone';
    const placed = await createPathGuard(home).place(asked);
    if (!placed.ok) return placed.problem === 'network_path' ? 'outside' : placed.problem === 'bad_name' ? 'gone' : 'unreadable';
    const { inside, exists, real } = placed.path;
    if (!inside) return 'outside';
    if (!exists) return 'gone';
    if (!samePath(path.resolve(home, asked), real)) return 'outside';
    const parts = path.relative(home, real).split(path.sep);
    return parts.some((part) => part.startsWith('.')) || (OTHERS.has(parts[0] ?? '') && (await this.#isWork(home))) ? 'gone' : { home, real };
  }

  /** The chat whose folder a root is, or null. */
  chatOf(root: string): string | null {
    return CHAT.exec(root)?.[1] ?? null;
  }

  #dirOf(root: string): string | null {
    const threadId = this.chatOf(root);
    if (threadId !== null) return this.deps.dirOf(threadId);
    return root === 'work' ? this.deps.workDir : (this.deps.folders.get(root)?.path ?? null);
  }

  async #isWork(home: string): Promise<boolean> {
    return home === (await realOf(this.deps.workDir));
  }

  async #trash(real: string): Promise<Done> {
    try {
      await this.deps.trashItem(real);
    } catch {
      return no('in_use');
    }
    this.deps.gone(real);
    return { ok: true };
  }

  async #rename(real: string, name: string): Promise<Done> {
    if (BAD_NAME.test(name)) return no('bad_name');
    const to = path.join(path.dirname(real), name);
    if (to === real) return { ok: true };
    try {
      const [from, there] = await Promise.all([lstat(real), lstat(to).catch(() => null)]);
      // The same name in other capitals is the file itself on most disks.
      if (there && !(to.toLowerCase() === real.toLowerCase() && there.ino === from.ino && there.dev === from.dev)) return no('taken');
      await rename(real, to);
    } catch (error) {
      const code = codeOf(error);
      return no(code === 'ENOENT' ? 'gone' : code === 'EBUSY' || code === 'EPERM' || code === 'EACCES' ? 'in_use' : 'unreadable');
    }
    await this.deps.moved(real, to);
    return { ok: true };
  }
}

const realOf = (at: string): Promise<string | null> => realpath(at).catch(() => null);
