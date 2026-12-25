import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { documentFormatOf } from '@majarra/shared';
import { inspectDocument } from '../documents/inspect.js';
import { LAST_SIGN } from '../orchestrator/cut-short.js';
import { floorFor } from '../policy/approval-policy.js';
import { LIBRARY_BODY_MAX, type LibraryStore } from './library-store.js';
import { type FoundFile, walkFiles } from './walk-files.js';

/** When `recover` last looked: no run that began before is still going. */
const LOOKED = 'library_looked_at';
/** The end of the last run looked at. Runs are looked at in the order they end. */
const LOOKED_TO = 'library_looked_to';
/** When the app was last known to run. */
const ALIVE = 'library_alive_at';
/** A file is written to the disk a moment after the run, and its time may be rounded up. */
const LATE_MS = 5_000;

/** Finds the files a run made or changed, whatever tool made them, and puts them in the library. */

const KINDS: Readonly<Record<string, string>> = {
  document: 'docx doc odt rtf',
  deck: 'pptx ppt odp',
  pdf: 'pdf',
  sheet: 'xlsx xlsm xls ods csv tsv',
  image: 'png jpg jpeg gif webp svg avif bmp',
  page: 'html htm',
  text: 'txt md markdown tex srt vtt js mjs cjs ts tsx jsx css py rb go rs java kt c h cpp cs php swift sh ps1 bat sql r',
  data: 'json jsonl ndjson xml yaml yml toml geojson parquet sqlite ics',
};
const KIND_OF = new Map(Object.entries(KINDS).flatMap(([kind, list]) => list.split(' ').map((extension) => [extension, kind] as const)));
const NAMED = new RegExp(`\\.(?:${[...KIND_OF.keys()].join('|')})$`, 'i');
/** In a git copy the rest is the project's own code, which git keeps. */
const NAMED_IN_COPY = /\.(?:docx|pptx|pdf|xlsx|csv)$/i;

export const WATCH_LOOKED_MAX = 5_000;
export const WATCH_RECORDED_MAX = 200;
/** A larger file goes in without its words. */
const READ_MAX = 20 * 1024 * 1024;
const MARKUP = /<(script|style)\b[^>]*>[\s\S]*?<\/\1>|<[^>]+>/gi;

/** What a file is in the library, by its name; null for one that does not go in by itself. */
export const libraryKindOf = (name: string): string | null => KIND_OF.get(path.extname(name).slice(1).toLowerCase()) ?? null;

export interface FileWords {
  readonly bytes: number;
  readonly hash: string | null;
  readonly body?: string;
}

interface ChatFolder {
  readonly dir: string;
  readonly copy: boolean;
}

export interface LibraryWatchOptions {
  readonly db: DatabaseSync;
  readonly library: LibraryStore;
  /** Where a chat works on this PC, and whether that is its own copy of a git project; null when it works elsewhere. */
  readonly folderFor: (threadId: string) => ChatFolder | null;
  /** The cells of a spreadsheet as they show; null when it does not open. */
  readonly sheetWords: (file: string) => Promise<string | null>;
}

interface Run {
  readonly id: string;
  readonly thread_id: string;
  readonly bot_id: string | null;
  readonly started_at: string;
  readonly ended_at: string | null;
}

export class LibraryWatch {
  readonly #options: LibraryWatchOptions;
  #turn: Promise<unknown> = Promise.resolve();

  constructor(options: LibraryWatchOptions) {
    this.#options = options;
  }

  /** Looks through the folder of a chat after a run of it. Answers how many files went in. */
  runEnded({ threadId, runId }: { readonly threadId: string; readonly runId: string }): Promise<number> {
    const done = this.#turn.then(async () => {
      const folder = this.#options.folderFor(threadId);
      const run = this.#options.db.prepare('SELECT id, thread_id, bot_id, started_at, ended_at FROM run WHERE id = ?').get(runId) as Run | undefined;
      if (!run) return 0;
      const recorded = folder ? await this.#look(folder, [run]) : 0;
      if (run.ended_at !== null) this.#note(LOOKED_TO, run.ended_at);
      return recorded;
    });
    this.#turn = done.catch(() => undefined);
    return done;
  }

  /** The app still runs: a run that its end cuts short made nothing after the last of these. */
  beat(): void {
    this.#note(ALIVE, new Date().toISOString());
  }

  /**
   * After a start, before any run: takes in what the runs made that the end of the app cut short, or
   * that it did not get to look at. Those from before there was a library are left out. The runs are
   * read at once, and their folders once `ready`: each one time, for all its runs.
   */
  recover(ready: Promise<unknown> = Promise.resolve()): Promise<number> {
    const { db, folderFor } = this.#options;
    const last = this.#noted(LOOKED);
    const runs = (last === null
      ? []
      : db
          .prepare(
            `SELECT id, thread_id, bot_id, started_at, CASE WHEN status IN ('queued', 'running') THEN MAX(${LAST_SIGN}, ?) ELSE ended_at END AS ended_at
             FROM run WHERE started_at > ? AND (status IN ('queued', 'running') OR ended_at > ?) ORDER BY started_at`,
          )
          .all(this.#noted(ALIVE) ?? '', last, this.#noted(LOOKED_TO) ?? last)) as unknown as Run[];
    const now = new Date().toISOString();
    const done = this.#turn.then(async () => {
      await ready;
      const folders = new Map<string, { readonly folder: ChatFolder; readonly runs: Run[] }>();
      for (const run of runs) {
        const folder = folderFor(run.thread_id);
        if (folder === null) continue;
        const known = folders.get(folder.dir);
        if (known) known.runs.push(run);
        else folders.set(folder.dir, { folder, runs: [run] });
      }
      let recorded = 0;
      for (const { folder, runs: its } of folders.values()) recorded += await this.#look(folder, its).catch(() => 0);
      this.#note(LOOKED, now);
      return recorded;
    });
    this.#turn = done.catch(() => undefined);
    return done;
  }

  #noted(key: string): string | null {
    const row = this.#options.db.prepare('SELECT value FROM app_meta WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  #note(key: string, at: string): void {
    this.#options.db
      .prepare('INSERT INTO app_meta (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
      .run(key, at, new Date().toISOString());
  }

  /** The size, the hash and the words of a file, for the item made of it. */
  async wordsOf(file: Pick<FoundFile, 'path' | 'bytes'>): Promise<FileWords> {
    const { bytes } = file;
    if (bytes > READ_MAX) return { bytes, hash: null };
    const read = await readFile(file.path);
    const body = await this.#body(file.path, read);
    return { bytes: read.byteLength, hash: createHash('sha256').update(read).digest('hex'), ...(body !== null && { body }) };
  }

  async #body(file: string, bytes: Buffer): Promise<string | null> {
    const kind = libraryKindOf(file);
    const format = documentFormatOf(file);
    if (format !== null) {
      const check = inspectDocument(bytes, format);
      return check.ok ? check.text : null;
    }
    if (kind === 'sheet') return this.#options.sheetWords(file);
    if (kind !== 'text' && kind !== 'data' && kind !== 'page') return null;
    // Not text after all, whatever its name says.
    if (bytes.subarray(0, 8_000).includes(0)) return null;
    const text = bytes.subarray(0, LIBRARY_BODY_MAX * 8).toString('utf8');
    return kind === 'page' ? text.replace(MARKUP, ' ').replace(/\s+/g, ' ') : text;
  }

  /** Takes in what changed in a folder while these runs of it worked. */
  async #look(folder: ChatFolder, runs: readonly Run[]): Promise<number> {
    const { library } = this.#options;
    const root = await realpath(folder.dir).catch(() => null);
    if (root === null) return 0;
    const spans = runs.map((run) => ({ run, from: Date.parse(run.started_at), to: run.ended_at === null ? Infinity : Date.parse(run.ended_at) + LATE_MS }));
    const during = (file: FoundFile): Run[] => spans.filter(({ from, to }) => file.mtimeMs >= from && file.mtimeMs <= to).map(({ run }) => run);
    const { files } = await walkFiles(root, { max: WATCH_LOOKED_MAX, named: folder.copy ? NAMED_IN_COPY : NAMED });
    const changed = files
      .filter((f) => during(f).length > 0 && floorFor({ tool: 'Read', engineRisk: 'low', input: { file_path: f.path } }, [root]) !== 'credential')
      .toSorted((a, b) => b.mtimeMs - a.mtimeMs)
      .slice(0, WATCH_RECORDED_MAX);
    const beside = new Map(changed.length === 0 ? [] : runs.map((run) => [run.id, this.#beside(run, folder.dir)] as const));
    const read = new Map<string, readonly string[]>();
    const calls = ({ id }: Run): readonly string[] => read.get(id) ?? (read.set(id, this.#calls(id)).get(id) as readonly string[]);
    let recorded = 0;
    // The newest last, so that it is first in the library.
    for (const file of changed.reverse()) {
      const kind = libraryKindOf(file.path);
      const old = library.at('file', file.path);
      const words = await this.wordsOf(file).catch(() => null);
      if (kind === null || words === null || (old && old.bytes === words.bytes && old.hash === words.hash)) continue;
      const at = during(file).flatMap((run) => [run, ...(beside.get(run.id) ?? [])]);
      // The only chat at work made it, or the only one whose calls name it.
      const by = ofOneChat(at) ?? ofOneChat(at.filter((run) => calls(run).some((call) => names(call, file.rel))));
      const name = path.basename(file.path);
      library.record({ kind, title: path.parse(name).name, name, source: 'file', ref: file.path, botId: by?.bot_id ?? null, threadId: by?.thread_id ?? null, ...words });
      recorded++;
    }
    return recorded;
  }

  /** Runs of other chats that worked in the same folder at the same time. */
  #beside(run: Run, dir: string): Run[] {
    const { db, folderFor } = this.#options;
    const others = db
      .prepare("SELECT id, thread_id, bot_id, started_at, ended_at FROM run WHERE thread_id <> ? AND started_at <= ? AND (ended_at >= ? OR (ended_at IS NULL AND status = 'running' AND started_at > ?))")
      .all(run.thread_id, run.ended_at ?? new Date().toISOString(), run.started_at, this.#noted(LOOKED) ?? '') as unknown as Run[];
    return others.filter((other) => folderFor(other.thread_id)?.dir === dir);
  }

  #calls(runId: string): string[] {
    const rows = this.#options.db.prepare('SELECT input_json FROM tool_run WHERE run_id = ? AND input_json IS NOT NULL').all(runId) as { input_json: string }[];
    return rows.map((row) => row.input_json);
  }
}

/** The first of these runs when all are of one chat. */
const ofOneChat = (runs: readonly Run[]): Run | undefined => (runs.every((r) => r.thread_id === runs[0]?.thread_id) ? runs[0] : undefined);

const ESCAPED = /\\(u[0-9a-f]{4}|.)/gi;
const NAME_BEFORE = /[^\s/\\"'`=:;,|&<>(]/;
const NAME_AFTER = /^(?:[\p{L}\p{N}_-]|\.[\p{L}\p{N}])/u;

/** Whether a call's input, which is JSON, holds the file's name by itself and not as a part of another. */
function names(call: string, rel: string): boolean {
  const name = path.posix.basename(rel);
  const text = call.replace(ESCAPED, (_, code: string) => ('nrt'.includes(code) ? ' ' : code));
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
    const end = at + name.length;
    if (!NAME_BEFORE.test(text.charAt(at - 1)) && !NAME_AFTER.test(text.slice(end, end + 3))) return true;
  }
  return false;
}
