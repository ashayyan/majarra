/** A SheetService on a real folder and database, with the books in this thread. */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import * as disk from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { answerCall, BookHost, type BookStep, DraftStore, newWorkbook, openDatabase, openWorkbook, runMigrations } from '@majarra/core';
import { IronCalc } from '@majarra/core/sheets-calc';
import { type CellIn, parseFilesChangedPayload, sheetBookSchema, type FilesChangedPayload, type SheetBookView, type SheetOp } from '@majarra/shared';
import type { SheetFs } from '../src/sheet-files.js';
import { SheetOriginals } from '../src/sheet-originals.js';
import { BooksLostError, type SheetTransport } from '../src/sheet-worker.js';
import { SheetService, type SheetServiceDeps } from '../src/sheets.js';

export const CHAT = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
export const BOT = '5b0c7c62-6f5b-4e0e-9f43-0d6c5b1f1a11';
const WASM = readFileSync(path.join(import.meta.dirname, '../../../../packages/core/node_modules/@ironcalc/wasm/wasm_bg.wasm'));

export const workbook = (rows: CellIn[][]): Uint8Array => newWorkbook([{ name: 'One', rows }]);
export const set = (cells: Record<string, CellIn>, sheet = 'One'): SheetOp => ({ op: 'set', sheet, cells: Object.entries(cells).map(([at, v]) => ({ at, v })) });

/** What the cells of a file on the disk hold. */
export function onDisk(file: string, sheet = 'One'): unknown[][] {
  const opened = openWorkbook(readFileSync(file), file);
  if (!opened.ok) throw new Error(opened.problem);
  const rows: unknown[][] = [];
  opened.book.sheet(sheet)?.rows.each((row, n) => {
    rows[n - 1] = Array.from({ length: row.width }, (_, i) => row.cell(i + 1)?.v ?? null);
  });
  return rows;
}

export class Setup {
  readonly base = realpathSync(mkdtempSync(path.join(tmpdir(), 'majarra-sheets-')));
  readonly work = path.join(this.base, 'workspace');
  readonly documents = path.join(this.base, 'documents');
  readonly db: DatabaseSync = openDatabase(':memory:');
  readonly sent: FilesChangedPayload[] = [];
  readonly remembered: { path: string; botId: string | null; threadId: string | null }[] = [];
  readonly services: SheetService[] = [];
  covers = false;
  folder: string | null = this.work;
  chosen: string | undefined;
  asked: { defaultPath: string; filters: { extensions: string[] }[] } | undefined;
  /** Replaces a call to the disk. */
  fs: Partial<SheetFs> = {};
  /** Called before each step; a throw is what the step answers. */
  before: (step: BookStep) => void = () => undefined;
  #host = this.#newHost();
  #epoch = 0;

  constructor() {
    mkdirSync(this.work);
    mkdirSync(this.documents);
    runMigrations(this.db);
  }

  #newHost(): BookHost {
    return new BookHost(() => new IronCalc(WASM));
  }

  /** The worker ends, and every open book with it. */
  lose(): BooksLostError {
    this.#host.dispose();
    this.#host = this.#newHost();
    this.#epoch++;
    return new BooksLostError();
  }

  service(more: Partial<SheetServiceDeps> = {}): SheetService {
    const epoch = () => this.#epoch;
    const transport: SheetTransport = {
      get epoch() {
        return epoch();
      },
      run: async (step, id, ask) => {
        await Promise.resolve();
        this.before(step);
        const reply = answerCall(this.#host, structuredClone({ n: 1, step, id, ask }));
        if (!reply.ok) throw new Error(reply.error);
        return structuredClone(reply.answer) as never;
      },
      dispose: () => Promise.resolve(),
    };
    const service = new SheetService({
      transport,
      drafts: new DraftStore(this.db),
      originals: new SheetOriginals(path.join(this.base, 'originals')),
      workDir: this.work,
      folderFor: () => this.folder,
      covers: () => this.covers,
      botOf: () => BOT,
      remember: ({ path: at, botId, threadId }) => {
        this.remembered.push({ path: at, botId, threadId });
        return Promise.resolve(CHAT);
      },
      send: (payload) => {
        const parsed = parseFilesChangedPayload(payload);
        if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues));
        this.sent.push(parsed.payload);
      },
      showSaveDialog: (options) => {
        this.asked = options;
        return Promise.resolve(this.chosen === undefined ? { canceled: true } : { canceled: false, filePath: this.chosen });
      },
      defaultDir: () => this.documents,
      fs: {
        lstat: disk.lstat,
        realpath: disk.realpath,
        readFile: disk.readFile,
        access: disk.access,
        open: ((...args: Parameters<typeof disk.open>) => (this.fs.open ?? disk.open)(...args)) as typeof disk.open,
      },
      lookEveryMs: 0,
      ...more,
    });
    this.services.push(service);
    return service;
  }

  /** Writes a file and opens it as the person does in the chat. */
  async opened(service: SheetService, name: string, bytes: Uint8Array | string, dir = this.work): Promise<{ file: string; book: SheetBookView }> {
    const file = path.join(dir, name);
    await disk.writeFile(file, bytes);
    return { file, book: await this.open(service, file) };
  }

  async open(service: SheetService, file: string): Promise<SheetBookView> {
    const opened = await service.openPath(file, CHAT);
    if (!opened.ok) throw new Error(opened.problem);
    return sheetBookSchema.parse(opened.book);
  }

  async cells(service: SheetService, token: string, sheet = 'One'): Promise<(string | null)[][]> {
    const page = await service.rows({ token, sheet, view: null, from: 1, count: 20, col: 1, cols: 2 });
    return page.rows.map((row) => row.cells.map((cell) => cell?.t ?? null));
  }

  async close(): Promise<void> {
    for (const service of this.services) await service.dispose();
    this.#host.dispose();
    this.db.close();
    rmSync(this.base, { recursive: true, force: true });
  }
}
