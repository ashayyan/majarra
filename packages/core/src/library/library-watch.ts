import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { documentFormatOf } from '@majarra/shared';
import { inspectDocument } from '../documents/inspect.js';
import { floorFor } from '../policy/approval-policy.js';
import { LIBRARY_BODY_MAX, type LibraryStore } from './library-store.js';
import { type FoundFile, walkFiles } from './walk-files.js';

/** When `recover` last looked: no run that began before is still going. */
const LOOKED = 'library_looked_at';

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

export interface LibraryWatchOptions {
  readonly db: DatabaseSync;
  readonly library: LibraryStore;
  /** Where a chat works on this PC, and whether that is its own copy of a git project; null when it works elsewhere. */
  readonly folderFor: (threadId: string) => { readonly dir: string; readonly copy: boolean } | null;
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
    const done = this.#turn.then(() => this.#look(threadId, runId));
    this.#turn = done.catch(() => undefined);
    return done;
  }

  /**
   * After a start, before any run: takes in what the runs made that the end of the app cut short.
   * Each is looked at once, and those from before there was a library not at all.
   */
  recover(): Promise<number> {
    const { db } = this.#options;
    const last = this.#lookedAt();
    const runs = (last === null ? [] : db.prepare("SELECT id, thread_id FROM run WHERE started_at > ? AND status IN ('running', 'cancelled') ORDER BY started_at").all(last)) as unknown as Run[];
    const now = new Date().toISOString();
    const done = this.#turn.then(async () => {
      let recorded = 0;
      for (const run of runs) recorded += await this.#look(run.thread_id, run.id).catch(() => 0);
      db.prepare('INSERT INTO app_meta (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').run(LOOKED, now, now);
      return recorded;
    });
    this.#turn = done.catch(() => undefined);
    return done;
  }

  #lookedAt(): string | null {
    const row = this.#options.db.prepare('SELECT value FROM app_meta WHERE key = ?').get(LOOKED) as { value: string } | undefined;
    return row?.value ?? null;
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

  async #look(threadId: string, runId: string): Promise<number> {
    const { db, library, folderFor } = this.#options;
    const folder = folderFor(threadId);
    const run = db.prepare('SELECT id, thread_id, bot_id, started_at, ended_at FROM run WHERE id = ?').get(runId) as Run | undefined;
    const root = folder && (await realpath(folder.dir).catch(() => null));
    if (!folder || !run || root === null) return 0;
    const since = Date.parse(run.started_at);
    const { files } = await walkFiles(root, { max: WATCH_LOOKED_MAX, named: folder.copy ? NAMED_IN_COPY : NAMED });
    const changed = files
      .filter((f) => f.mtimeMs >= since && floorFor({ tool: 'Read', engineRisk: 'low', input: { file_path: f.path } }, [root]) !== 'credential')
      .toSorted((a, b) => b.mtimeMs - a.mtimeMs)
      .slice(0, WATCH_RECORDED_MAX);
    if (changed.length === 0) return 0;
    const runs = [run, ...this.#beside(run, folder.dir)].map((r) => ({ ...r, calls: this.#calls(r.id) }));
    let recorded = 0;
    // The newest last, so that it is first in the library.
    for (const file of changed.reverse()) {
      const kind = libraryKindOf(file.path);
      const old = library.at('file', file.path);
      const words = await this.wordsOf(file).catch(() => null);
      if (kind === null || words === null || (old && old.bytes === words.bytes && old.hash === words.hash)) continue;
      const named = runs.filter((r) => r.calls.some((call) => names(call, file.rel)));
      const by = runs.length === 1 ? run : named.length === 1 ? named[0] : undefined;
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
      .all(run.thread_id, run.ended_at ?? new Date().toISOString(), run.started_at, this.#lookedAt() ?? '') as unknown as Run[];
    return others.filter((other) => folderFor(other.thread_id)?.dir === dir);
  }

  #calls(runId: string): string[] {
    const rows = this.#options.db.prepare('SELECT input_json FROM tool_run WHERE run_id = ? AND input_json IS NOT NULL').all(runId) as { input_json: string }[];
    return rows.map((row) => row.input_json);
  }
}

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
