import { Worker } from 'node:worker_threads';
import type { BookAnswer, BookAsk, BookStep, HostCall, HostReply } from '@majarra/core';

/** Where the steps on open books run: a worker in the app, the same code in this thread in tests. */
export interface SheetTransport {
  /** Goes up when every open book was lost, and each has to be opened again. */
  readonly epoch: number;
  run<K extends BookStep>(step: K, id: string, ask: BookAsk<K>): Promise<BookAnswer<K>>;
  dispose(): Promise<void>;
}

/** The worker ended before it answered. What the step did is lost with the open books. */
export class BooksLostError extends Error {
  constructor() {
    super('the spreadsheet worker ended');
    this.name = 'BooksLostError';
  }
}

export interface SheetWorkerOptions {
  readonly start: () => Worker;
  /** A worker with work to do that says nothing for this long is ended. */
  readonly silentMs?: number;
}

const SILENT_MS = 20_000;
const HEAP_MB = 2_048;

/** Runs `sheet-worker.cjs`, started with the first book. */
export const startSheetWorker = (file: string | URL): Worker => new Worker(file, { execArgv: [], resourceLimits: { maxOldGenerationSizeMb: HEAP_MB } });

export function createSheetWorker({ start, silentMs = SILENT_MS }: SheetWorkerOptions): SheetTransport {
  const waiting = new Map<number, { resolve(answer: unknown): void; reject(error: Error): void }>();
  let worker: Worker | null = null;
  let timer: NodeJS.Timeout | undefined;
  let last = 0;
  let epoch = 0;

  const lost = (from: Worker): void => {
    if (from !== worker) return;
    worker = null;
    epoch++;
    clearTimeout(timer);
    const left = [...waiting.values()];
    waiting.clear();
    void from.terminate();
    for (const { reject } of left) reject(new BooksLostError());
  };
  const watch = (of: Worker): void => {
    clearTimeout(timer);
    if (waiting.size > 0) timer = setTimeout(() => lost(of), silentMs);
  };
  const running = (): Worker => {
    if (worker) return worker;
    const started = start();
    worker = started;
    started.on('message', (reply: HostReply) => {
      const asked = waiting.get(reply.n);
      waiting.delete(reply.n);
      watch(started);
      if (reply.ok) asked?.resolve(reply.answer);
      else asked?.reject(new Error(reply.error));
    });
    started.on('error', () => lost(started));
    started.on('exit', () => lost(started));
    started.unref();
    return started;
  };

  return {
    get epoch() {
      return epoch;
    },
    run<K extends BookStep>(step: K, id: string, ask: BookAsk<K>): Promise<BookAnswer<K>> {
      return new Promise((resolve, reject) => {
        const to = running();
        const n = ++last;
        waiting.set(n, { resolve: (answer) => resolve(answer as BookAnswer<K>), reject });
        if (waiting.size === 1) watch(to);
        to.postMessage({ n, step, id, ask } satisfies HostCall);
      });
    },
    async dispose() {
      const from = worker;
      if (!from) return;
      lost(from);
      await from.terminate();
    },
  };
}
