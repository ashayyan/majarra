import type { DatabaseSync } from 'node:sqlite';
import type { EngineAdapter } from '../engines/types.js';
import type { Orchestrator } from '../orchestrator/orchestrator.js';
import type { ThreadStore } from '../store/index.js';

/**
 * P9-B1 token bench: runs a fixed task list through the real orchestrator and engine, then reads
 * each run's tokens back from the usage ledger's own rows (usage_event, source 'result'), so the
 * numbers are the ones the app shows. It never reads an engine's own files (the P1-Q3 token
 * audit); the engine reports usage on its stream like any run.
 *
 * Techniques are on/off flags recorded on every row. The harness does not know what a flag does:
 * the caller builds the engine and orchestrator for each set of flags, so a later technique (P9-B2
 * cache-stable injection, P9-B4 tool-output store, ...) is benched by wiring its flag there.
 * Approvals the engine asks for are denied: a bench run never writes, sends or runs anything.
 */

export const TOKEN_TECHNIQUES = ['cacheStable', 'outputTrim', 'repoMap', 'toolOutputStore'] as const;
export type TokenTechnique = (typeof TOKEN_TECHNIQUES)[number];
export type TechniqueFlags = Readonly<Record<TokenTechnique, boolean>>;

export const ALL_TECHNIQUES_OFF: TechniqueFlags = {
  cacheStable: false,
  outputTrim: false,
  repoMap: false,
  toolOutputStore: false,
};

export interface BenchTask {
  readonly id: string;
  readonly lang: 'en' | 'ar';
  readonly prompt: string;
  /** Files written into the run's workspace before the task, for tasks that read. */
  readonly files?: Readonly<Record<string, string>>;
  /** The task counts as finished when the reply contains one of these (case-insensitive). */
  readonly expect: readonly string[];
}

const LEDGER_TS = `export function parseLedger(line: string) {
  const [day, amount, note] = line.split(',');
  return { day, amount: Number(amount), note };
}
`;

const ORDERS_CSV = `order,city,total
1001,Riyadh,120
1002,Jeddah,75
1003,Riyadh,40
1004,Dammam,210
1005,Jeddah,15
`;

const NOTES_AR = `ملاحظات الاجتماع الأسبوعي
- تأجيل إطلاق الحملة إلى الأسبوع القادم.
- سارة تراجع الميزانية قبل يوم الخميس.
- نحتاج صورًا جديدة للصفحة الرئيسية.
`;

const ERROR_LOG = `2026-12-01 10:00:01 INFO server started on port 8080
2026-12-01 10:00:07 INFO request GET /health 200
2026-12-01 10:01:13 ERROR request POST /orders 500 TypeError: Cannot read properties of undefined (reading 'total')
2026-12-01 10:01:20 INFO request GET /health 200
`;

/**
 * The fixed list (P9-B1): ten small tasks, five in Arabic, each with a marker that shows it was
 * done. Six read a seeded file, so tool output and cache reuse show up in the numbers.
 */
export const BENCH_TASKS: readonly BenchTask[] = [
  {
    id: 'en-sum-orders',
    lang: 'en',
    prompt: 'Read orders.csv and tell me the total of all orders for Riyadh. Answer with the number only.',
    files: { 'orders.csv': ORDERS_CSV },
    expect: ['160'],
  },
  {
    id: 'en-find-error',
    lang: 'en',
    prompt: 'Read server.log and quote the HTTP path of the request that failed.',
    files: { 'server.log': ERROR_LOG },
    expect: ['/orders'],
  },
  {
    id: 'en-review-code',
    lang: 'en',
    prompt: 'Read ledger.ts. What type does the amount field have in the returned object? One word.',
    files: { 'ledger.ts': LEDGER_TS },
    expect: ['number'],
  },
  {
    id: 'en-regex',
    lang: 'en',
    prompt: 'Write a JavaScript regular expression that matches a Saudi mobile number like 0551234567. Reply with the regex only.',
    expect: ['05'],
  },
  {
    id: 'en-plan',
    lang: 'en',
    prompt: 'Give three short steps to move a small website from one host to another. Number them 1, 2, 3.',
    expect: ['3'],
  },
  {
    id: 'ar-summary',
    lang: 'ar',
    prompt: 'اقرأ الملف notes.txt ولخّص القرارات في سطرين.',
    files: { 'notes.txt': NOTES_AR },
    expect: ['الحملة', 'الميزانية'],
  },
  {
    id: 'ar-orders',
    lang: 'ar',
    prompt: 'اقرأ الملف orders.csv وأخبرني أي مدينة فيها أكبر طلب. أجب باسم المدينة كما هو في الملف.',
    files: { 'orders.csv': ORDERS_CSV },
    expect: ['Dammam'],
  },
  {
    id: 'ar-error',
    lang: 'ar',
    prompt: 'اقرأ الملف server.log واشرح بجملة واحدة سبب الخطأ، واذكر رمز الحالة.',
    files: { 'server.log': ERROR_LOG },
    expect: ['500'],
  },
  {
    id: 'ar-email',
    lang: 'ar',
    prompt: 'اكتب رسالة قصيرة لعميل تخبره أن طلبه سيصل يوم الأحد. ابدأ بكلمة "مرحبًا".',
    expect: ['مرحب'],
  },
  {
    id: 'ar-translate',
    lang: 'ar',
    prompt: 'ترجم إلى الإنجليزية: "تم حفظ الملف بنجاح".',
    expect: ['saved'],
  },
];

export interface BenchRow {
  readonly variant: string;
  readonly taskId: string;
  readonly lang: 'en' | 'ar';
  readonly repeat: number;
  readonly runId: string | null;
  readonly engine: string;
  readonly model: string | null;
  readonly techniques: TechniqueFlags;
  readonly outcome: string;
  readonly finished: boolean;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly costUsd: number | null;
  readonly ms: number;
}

export interface BenchVariant {
  readonly name: string;
  readonly techniques: TechniqueFlags;
}

/** What the caller builds for one task run: a fresh orchestrator on its own database. */
export interface BenchSetup {
  readonly db: DatabaseSync;
  readonly threads: ThreadStore;
  readonly orchestrator: Orchestrator;
  readonly engine: EngineAdapter;
  /** Called after the task, to close the engine and the database. */
  readonly close: () => Promise<void>;
}

export interface TokenBenchOptions {
  readonly tasks?: readonly BenchTask[];
  readonly variants: readonly BenchVariant[];
  readonly repeats?: number;
  /**
   * Builds the run for one task: writes task.files into a fresh workspace and wires the flags.
   * `approvals` is the sink for approval ids: the harness denies each one.
   */
  readonly setup: (task: BenchTask, techniques: TechniqueFlags, approvals: (approvalId: string) => void) => Promise<BenchSetup>;
  /** Text sent for a task; default the task's prompt (tests add a replay scenario line). */
  readonly promptFor?: (task: BenchTask) => string;
  readonly now?: () => number;
}

interface LedgerRun {
  engine: string;
  model: string | null;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number | null;
}

/** One run's tokens from the ledger's own rows: the engine's result usage, summed per run. */
export function ledgerRunTokens(db: DatabaseSync, runId: string): LedgerRun | null {
  const row = db
    .prepare(
      `SELECT MAX(engine) AS engine, MAX(model) AS model, COUNT(*) AS n,
              SUM(input_tokens) AS input, SUM(output_tokens) AS output,
              SUM(cache_read_tokens) AS cacheRead, SUM(cache_write_tokens) AS cacheWrite,
              SUM(cost_usd) AS cost
         FROM usage_event WHERE run_id = ? AND source = 'result'`,
    )
    .get(runId) as
    | { engine: string | null; model: string | null; n: number; input: number | null; output: number | null; cacheRead: number | null; cacheWrite: number | null; cost: number | null }
    | undefined;
  if (!row || row.n === 0 || row.engine === null) return null;
  return {
    engine: row.engine,
    model: row.model,
    input: row.input ?? 0,
    output: row.output ?? 0,
    cacheRead: row.cacheRead ?? 0,
    cacheWrite: row.cacheWrite ?? 0,
    cost: row.cost,
  };
}

/** Every assistant message the run wrote, in order. */
export function replyText(db: DatabaseSync, runId: string): string {
  const rows = db
    .prepare(`SELECT text FROM message WHERE run_id = ? AND role = 'assistant' ORDER BY created_at, rowid`)
    .all(runId) as { text: string }[];
  return rows.map((r) => r.text).join('\n');
}

export function finishedBy(task: BenchTask, reply: string): boolean {
  const text = reply.toLowerCase();
  return task.expect.some((marker) => text.includes(marker.toLowerCase()));
}

/** Runs every task under every variant, `repeats` times each, in a fixed order. */
export async function runTokenBench(options: TokenBenchOptions): Promise<BenchRow[]> {
  const tasks = options.tasks ?? BENCH_TASKS;
  const repeats = Math.max(1, Math.floor(options.repeats ?? 1));
  const now = options.now ?? Date.now;
  const promptFor = options.promptFor ?? ((t: BenchTask) => t.prompt);
  const rows: BenchRow[] = [];

  for (const variant of options.variants) {
    for (let repeat = 1; repeat <= repeats; repeat++) {
      for (const task of tasks) {
        let setup: BenchSetup | null = null;
        const pending: string[] = [];
        let deny: (approvalId: string) => void = (id) => pending.push(id);
        try {
          setup = await options.setup(task, variant.techniques, (id) => deny(id));
          const orch = setup.orchestrator;
          deny = (id) => void orch.decide(id, 'deny').catch(() => undefined);
          for (const id of pending.splice(0)) deny(id);

          const threadId = setup.threads.create({ title: `bench ${task.id}` }).id;
          const started = now();
          const run = orch.send({ threadId, text: promptFor(task) });
          const outcome = await run.done;
          const ms = now() - started;
          const usage = ledgerRunTokens(setup.db, run.runId);
          rows.push({
            variant: variant.name,
            taskId: task.id,
            lang: task.lang,
            repeat,
            runId: run.runId,
            engine: usage?.engine ?? setup.engine.id,
            model: usage?.model ?? null,
            techniques: variant.techniques,
            outcome,
            finished: outcome === 'done' && finishedBy(task, replyText(setup.db, run.runId)),
            inputTokens: usage?.input ?? 0,
            outputTokens: usage?.output ?? 0,
            cacheReadTokens: usage?.cacheRead ?? 0,
            cacheWriteTokens: usage?.cacheWrite ?? 0,
            costUsd: usage?.cost ?? null,
            ms,
          });
        } finally {
          await setup?.close();
        }
      }
    }
  }
  return rows;
}

export const BENCH_CSV_COLUMNS = [
  'variant',
  'task',
  'lang',
  'repeat',
  'engine',
  'model',
  ...TOKEN_TECHNIQUES,
  'outcome',
  'finished',
  'input_tokens',
  'output_tokens',
  'cache_read_tokens',
  'cache_write_tokens',
  'cost_usd',
  'ms',
] as const;

const csvCell = (value: string | number | boolean | null): string => {
  if (value === null) return '';
  const text = typeof value === 'boolean' ? (value ? '1' : '0') : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** The CSV the bench writes: one row per run, flags as 0/1, an unknown cost left empty. */
export function benchCsv(rows: readonly BenchRow[]): string {
  const lines = [BENCH_CSV_COLUMNS.join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.variant,
        r.taskId,
        r.lang,
        r.repeat,
        r.engine,
        r.model,
        ...TOKEN_TECHNIQUES.map((t) => r.techniques[t]),
        r.outcome,
        r.finished,
        r.inputTokens,
        r.outputTokens,
        r.cacheReadTokens,
        r.cacheWriteTokens,
        r.costUsd,
        Math.round(r.ms),
      ]
        .map(csvCell)
        .join(','),
    );
  }
  return `${lines.join('\n')}\n`;
}

export interface BenchSummary {
  readonly variant: string;
  readonly runs: number;
  readonly finished: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  /** Cache reads over all input-side tokens (input + cache read + cache write), 0..1. */
  readonly cacheReadShare: number;
}

/** Totals per variant, in the order the variants first appear. */
export function summarizeBench(rows: readonly BenchRow[]): BenchSummary[] {
  const by = new Map<string, { runs: number; finished: number; i: number; o: number; cr: number; cw: number }>();
  for (const r of rows) {
    const acc = by.get(r.variant) ?? { runs: 0, finished: 0, i: 0, o: 0, cr: 0, cw: 0 };
    acc.runs += 1;
    acc.finished += r.finished ? 1 : 0;
    acc.i += r.inputTokens;
    acc.o += r.outputTokens;
    acc.cr += r.cacheReadTokens;
    acc.cw += r.cacheWriteTokens;
    by.set(r.variant, acc);
  }
  return [...by].map(([variant, a]) => {
    const inputSide = a.i + a.cr + a.cw;
    return {
      variant,
      runs: a.runs,
      finished: a.finished,
      inputTokens: a.i,
      outputTokens: a.o,
      cacheReadTokens: a.cr,
      cacheWriteTokens: a.cw,
      cacheReadShare: inputSide === 0 ? 0 : a.cr / inputSide,
    };
  });
}
