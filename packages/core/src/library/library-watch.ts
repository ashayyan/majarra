import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { documentFormatOf } from '@majarra/shared';
import { inspectDocument } from '../documents/inspect.js';
import { floorFor } from '../policy/approval-policy.js';
import { LIBRARY_BODY_MAX, type LibraryStore } from './library-store.js';
import { type FoundFile, walkFiles } from './walk-files.js';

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
      .prepare("SELECT id, thread_id, bot_id, started_at, ended_at FROM run WHERE thread_id <> ? AND started_at <= ? AND (ended_at >= ? OR (ended_at IS NULL AND status = 'running'))")
      .all(run.thread_id, run.ended_at ?? new Date().toISOString(), run.started_at) as unknown as Run[];
    return others.filter((other) => folderFor(other.thread_id)?.dir === dir);
  }

  #calls(runId: string): string[] {
    const rows = this.#options.db.prepare('SELECT input_json FROM tool_run WHERE run_id = ? AND input_json IS NOT NULL').all(runId) as { input_json: string }[];
    return rows.map((row) => row.input_json);
  }
}

/** Whether a call's input holds the file's name. A path in it is written as JSON. */
const names = (call: string, rel: string): boolean => call.includes(JSON.stringify(path.posix.basename(rel)).slice(1, -1));
