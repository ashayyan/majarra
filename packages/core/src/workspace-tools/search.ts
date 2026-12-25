import path from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { Worker } from 'node:worker_threads';
import { floorFor } from '../policy/approval-policy.js';
import type { FoundLine, GrepOrder, SearchJob, SearchReply } from './search-worker.js';

/** One search: Glob when `grep` is null. */
export interface SearchRequest {
  readonly folder: string;
  /** Search this one file in the folder. The person or the policy already let it through by name. */
  readonly file?: string;
  readonly glob?: string;
  /** Names at the top of the folder that are left out, in lower case. */
  readonly without?: ReadonlySet<string>;
  readonly grep: { readonly pattern: string; readonly ignoreCase: boolean } | null;
  readonly fileBytesMax: number;
  readonly linesMax: number;
}

export interface SearchOutcome {
  readonly ended: 'done' | 'timeout' | 'cancelled' | 'failed';
  /** Files that fit, newest first, with `/` between folders; none the policy guards as private. */
  readonly names: readonly string[];
  readonly lines: readonly FoundLine[];
  /** Files left out because they may hold passwords or keys. */
  readonly guarded: number;
  readonly tooBig: number;
  /** More lines match than were asked for. */
  readonly more: boolean;
  /** The folder holds more files than one search looks at. */
  readonly cut: boolean;
}

/** Names judged before the main thread gets a turn for anything else. */
const JUDGE_AT_ONCE = 500;
const WORKER_HEAP_MB = 512;

/**
 * Runs one search in a thread of its own. This side only judges names, with the policy's own
 * floor, and ends the thread at the time limit or on cancel, also in the middle of one slow match.
 */
export function search(request: SearchRequest, options: { readonly workerFile: string | URL; readonly timeoutMs: number; readonly signal: AbortSignal }): Promise<SearchOutcome> {
  const { folder } = request;
  let names: readonly string[] = [];
  const lines: FoundLine[] = [];
  let guarded = 0;
  let cut = false;
  const job: SearchJob = { folder, names: request.file === undefined ? null : [request.file], glob: request.glob ?? null, without: [...(request.without ?? [])], fileBytesMax: request.fileBytesMax, linesMax: request.linesMax };

  return new Promise((resolve) => {
    let over = false;
    let worker: Worker | undefined;
    const finish = (ended: SearchOutcome['ended'], tooBig = 0, more = false): void => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      options.signal.removeEventListener('abort', onAbort);
      void worker?.terminate();
      resolve({ ended, names, lines, guarded, tooBig, more, cut });
    };
    const onAbort = (): void => finish('cancelled');
    const timer = setTimeout(() => finish('timeout'), options.timeoutMs);
    if (options.signal.aborted) return finish('cancelled');
    options.signal.addEventListener('abort', onAbort, { once: true });

    const judge = async (found: readonly string[]): Promise<void> => {
      const open: string[] = [];
      for (const [i, name] of found.entries()) {
        if (i % JUDGE_AT_ONCE === JUDGE_AT_ONCE - 1) await nextTurn();
        if (over) return;
        const real = path.join(folder, name);
        if (request.file === undefined && floorFor({ tool: 'Read', engineRisk: 'low', input: { file_path: real } }, [folder]) === 'credential') guarded += 1;
        else open.push(name);
      }
      names = open;
      if (request.grep === null) finish('done');
      else worker?.postMessage({ ...request.grep, names: open } satisfies GrepOrder);
    };

    try {
      worker = new Worker(options.workerFile, { workerData: job, execArgv: [], resourceLimits: { maxOldGenerationSizeMb: WORKER_HEAP_MB } });
    } catch {
      return finish('failed');
    }
    worker.on('error', () => finish('failed'));
    worker.on('exit', () => finish('failed'));
    worker.on('message', (reply: SearchReply) => {
      if (reply.kind === 'names') {
        cut = reply.cut;
        void judge(reply.names);
      } else if (reply.kind === 'lines') lines.push(...reply.lines);
      else finish('done', reply.tooBig, reply.more);
    });
  });
}
