import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { moveInto } from '@majarra/core';

/** Files as they were before Majarra changed them, in the app's own folder, so a person can go back. */

export const ORIGINALS_MAX = 20;
export const ORIGINALS_BYTES_MAX = 500 * 1024 * 1024;

interface Entry {
  readonly key: string;
  readonly file: string;
  readonly bytes: number;
  /** The sha256 of what Majarra wrote last. A file that still has it holds no other program's work. */
  readonly last: string;
  /** A write that has not ended: the names of what the file held and of what it gets. */
  readonly writing?: { readonly before: string; readonly after: string };
}

const isName = (name: unknown): boolean => typeof name === 'string' && /^[0-9a-f-]{36}\.[a-z]+$/.test(name);
const isEntry = (e: unknown): e is Entry => {
  const { key, file, bytes, last, writing } = (e ?? {}) as Record<string, unknown>;
  const { before, after } = (writing ?? {}) as Record<string, unknown>;
  return typeof key === 'string' && typeof bytes === 'number' && typeof last === 'string' && isName(file) && (writing === undefined || (isName(before) && isName(after)));
};

/** Whether a write of `after` over `before` that stopped anywhere leaves this. Power that goes leaves zeros too. */
function isBetween(now: Uint8Array, before: Uint8Array, after: Uint8Array): boolean {
  if (now.byteLength < Math.min(before.byteLength, after.byteLength) || now.byteLength > Math.max(before.byteLength, after.byteLength)) return false;
  return now.every((byte, i) => byte === before[i] || byte === after[i] || byte === 0);
}

export const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

export class SheetOriginals {
  #entries: Promise<Entry[]> | undefined;
  #turn: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly dir: string,
    private readonly limits: { readonly files: number; readonly bytes: number } = { files: ORIGINALS_MAX, bytes: ORIGINALS_BYTES_MAX },
  ) {}

  /**
   * Majarra is about to write `after` over `before`. Both are kept until `wrote`, so a write that never
   * ends can be told and undone. What was there becomes the original, unless it is only Majarra's own
   * work on one that is kept.
   */
  begin(key: string, extension: string, before: Uint8Array, after: Uint8Array): Promise<void> {
    return this.inTurn(async (entries) => {
      const put = async (bytes: Uint8Array): Promise<string> => {
        const name = `${randomUUID()}.${extension}`;
        await writeFile(path.join(this.dir, name), bytes, { flush: true });
        return name;
      };
      const last = sha256(before);
      const old = entries.find((e) => e.key === key);
      const was = await put(before);
      const entry = old?.last === last ? old : { key, file: was, bytes: before.byteLength, last };
      const next = { ...entry, writing: { before: was, after: await put(after) } };
      return this.cut([...entries.filter((e) => e !== old), next]);
    });
  }

  /**
   * What the file holds by right, when `now` is what is on the disk: the same, or what was there
   * before a write that stopped halfway.
   */
  async meant(key: string, now: Uint8Array): Promise<Uint8Array> {
    const writing = (await this.entries()).find((e) => e.key === key)?.writing;
    if (!writing) return now;
    const [before, after] = await Promise.all([writing.before, writing.after].map((name) => readFile(path.join(this.dir, name)).catch(() => null)));
    const hash = sha256(now);
    if (before && after && hash !== sha256(before) && hash !== sha256(after) && isBetween(now, before, after)) return before;
    if (before) await this.wrote(key, after && hash === sha256(after) ? hash : sha256(before)).catch(() => undefined);
    return now;
  }

  /** The write ended and the file holds this: the original stays the one that is kept. */
  wrote(key: string, hash: string): Promise<void> {
    return this.inTurn((entries) => entries.map(({ writing, ...e }) => (e.key === key ? { ...e, last: hash } : { ...e, ...(writing && { writing }) })));
  }

  /** A file or a folder has another path: the originals of what is there follow. */
  moved(from: string, to: string): Promise<void> {
    return this.inTurn((entries) => {
      const at = (key: string, place: string): boolean => key === place || key.startsWith(place + path.sep);
      const follow = entries.filter((e) => at(e.key, from));
      if (follow.length === 0) return entries;
      // What had the new path before is not there any more, and neither is its original.
      const old = entries.filter((e) => at(e.key, to) && !follow.includes(e));
      return entries.filter((e) => !old.includes(e)).map((e) => (follow.includes(e) ? { ...e, key: to + e.key.slice(from.length) } : e));
    });
  }

  async get(key: string): Promise<Uint8Array | null> {
    const entry = (await this.entries()).find((e) => e.key === key);
    return entry ? await readFile(path.join(this.dir, entry.file)).catch(() => null) : null;
  }

  /** The newest that fit. The one just kept stays, whatever its size. */
  private cut(entries: readonly Entry[]): Entry[] {
    let room = this.limits.bytes;
    let full = false;
    return entries
      .toReversed()
      .filter((e, i) => {
        room -= e.bytes;
        full ||= i >= this.limits.files || (room < 0 && i > 0);
        return !full;
      })
      .toReversed();
  }

  private entries(): Promise<Entry[]> {
    return (this.#entries ??= readFile(path.join(this.dir, 'index.json'), 'utf8')
      .then((text): Entry[] => {
        const read: unknown = JSON.parse(text);
        return Array.isArray(read) ? read.filter(isEntry) : [];
      })
      .catch((): Entry[] => []));
  }

  /** Removes the files that nothing names. */
  private async sweep(): Promise<void> {
    const named = new Set(['index.json', ...(await this.entries()).flatMap(({ file, writing }) => [file, writing?.before, writing?.after])]);
    for (const name of await readdir(this.dir)) if (!named.has(name)) await rm(path.join(this.dir, name), { force: true });
  }

  private inTurn(work: (entries: Entry[]) => Entry[] | Promise<Entry[]>): Promise<void> {
    const done = this.#turn.then(async () => {
      await mkdir(this.dir, { recursive: true });
      const old = await this.entries();
      try {
        const next = await work(old);
        if (next === old) return;
        const index = path.join(this.dir, 'index.json');
        await writeFile(`${index}.tmp`, JSON.stringify(next), { flush: true });
        await moveInto(`${index}.tmp`, index);
        this.#entries = Promise.resolve(next);
      } finally {
        await this.sweep().catch(() => undefined);
      }
    });
    this.#turn = done.catch(() => undefined);
    return done;
  }
}
