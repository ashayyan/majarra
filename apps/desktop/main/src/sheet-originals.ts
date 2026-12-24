import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** Files as they were before Majarra changed them, in the app's own folder, so a person can go back. */

export const ORIGINALS_MAX = 20;
export const ORIGINALS_BYTES_MAX = 500 * 1024 * 1024;

interface Entry {
  readonly key: string;
  readonly file: string;
  readonly bytes: number;
  /** The sha256 of what Majarra wrote last. A file that still has it holds no other program's work. */
  readonly last: string;
}

const isEntry = (e: unknown): e is Entry => {
  const { key, file, bytes, last } = (e ?? {}) as Record<string, unknown>;
  return typeof key === 'string' && typeof bytes === 'number' && typeof last === 'string' && typeof file === 'string' && /^[0-9a-f-]{36}\.[a-z]+$/.test(file);
};

export const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

export class SheetOriginals {
  #entries: Promise<Entry[]> | undefined;
  #turn: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly dir: string,
    private readonly limits: { readonly files: number; readonly bytes: number } = { files: ORIGINALS_MAX, bytes: ORIGINALS_BYTES_MAX },
  ) {}

  /** Keeps a file as it is now, unless what is on the disk is only Majarra's own work on one that is kept. */
  keep(key: string, extension: string, bytes: Uint8Array): Promise<void> {
    return this.inTurn(async (entries) => {
      const hash = sha256(bytes);
      const old = entries.find((e) => e.key === key);
      if (old?.last === hash) return entries;
      const file = `${randomUUID()}.${extension}`;
      await writeFile(path.join(this.dir, file), bytes);
      const next = [...entries.filter((e) => e !== old), { key, file, bytes: bytes.byteLength, last: hash }];
      const cut = this.cut(next);
      await this.write(cut);
      for (const gone of entries.filter((e) => !cut.includes(e))) await rm(path.join(this.dir, gone.file), { force: true });
      return cut;
    });
  }

  /** Majarra wrote this to the file: the original stays the one that is kept. */
  wrote(key: string, hash: string): Promise<void> {
    return this.inTurn(async (entries) => {
      const next = entries.map((e) => (e.key === key ? { ...e, last: hash } : e));
      await this.write(next);
      return next;
    });
  }

  /** A file or a folder has another path: the originals of what is there follow. */
  moved(from: string, to: string): Promise<void> {
    return this.inTurn(async (entries) => {
      const at = (key: string, place: string): boolean => key === place || key.startsWith(place + path.sep);
      const follow = entries.filter((e) => at(e.key, from));
      if (follow.length === 0) return entries;
      // What had the new path before is not there any more, and neither is its original.
      const old = entries.filter((e) => at(e.key, to) && !follow.includes(e));
      const next = entries.filter((e) => !old.includes(e)).map((e) => (follow.includes(e) ? { ...e, key: to + e.key.slice(from.length) } : e));
      await this.write(next);
      for (const gone of old) await rm(path.join(this.dir, gone.file), { force: true });
      return next;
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

  private async write(entries: readonly Entry[]): Promise<void> {
    const index = path.join(this.dir, 'index.json');
    await writeFile(`${index}.tmp`, JSON.stringify(entries));
    await rename(`${index}.tmp`, index);
  }

  private inTurn(work: (entries: Entry[]) => Promise<Entry[]>): Promise<void> {
    const done = this.#turn.then(async () => {
      await mkdir(this.dir, { recursive: true });
      const next = await work(await this.entries());
      this.#entries = Promise.resolve(next);
    });
    this.#turn = done.catch(() => undefined);
    return done;
  }
}
