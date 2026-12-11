import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { DeltaTracker, readClaudeMetrics, type MetricPoint } from './otlp-metrics.js';

/** Largest OTLP export we read. Claude Code's metric exports are a few KB. */
export const OTLP_MAX_BODY_BYTES = 1_000_000;
const METRICS_PATH = '/v1/metrics';

/** Codes and statuses only: never a token, header or body. */
export interface OtlpLogEntry {
  readonly event: 'otlp-rejected' | 'otlp-write-failed';
  readonly status?: number;
}

export interface OtlpReceiverOptions {
  readonly db: DatabaseSync;
  /** usage_event.engine for the rows. Default 'claude'. */
  readonly engine?: string;
  readonly newId?: () => string;
  readonly now?: () => Date;
  readonly log?: (entry: OtlpLogEntry) => void;
  /**
   * Rows were written for this run (null: the process had no run yet), so the ledger can roll
   * that run's day up again: OTel often lands after the run's `result` (P1-B5). Errors are swallowed.
   */
  readonly onUsage?: (runId: string | null) => void;
}

/**
 * One engine process's right to send telemetry. Its datapoints go to the run set last with
 * `setRun` (the process's current, or else last, turn). Revoke it when the process is gone.
 */
export interface TelemetryLease {
  /** `http://127.0.0.1:<port>`; the metrics path is `/v1/metrics`. */
  readonly endpoint: string;
  /** Bearer token for this lease. Secret: goes into the child's environment only, never a log. */
  readonly token: string;
  setRun(runId: string | null): void;
  revoke(): void;
}

/** What an engine adapter needs: a fresh lease per process it starts. */
export interface TelemetrySink {
  lease(): TelemetryLease;
}

export interface OtlpReceiver extends TelemetrySink {
  readonly port: number;
  readonly endpoint: string;
  close(): Promise<void>;
}

interface LeaseState {
  readonly digest: Buffer;
  runId: string | null;
  readonly tracker: DeltaTracker;
}

const digestOf = (token: string): Buffer => createHash('sha256').update(token, 'utf8').digest();

function sendStatus(res: ServerResponse, status: number, extra: Record<string, string> = {}): void {
  res.writeHead(status, { 'content-length': '0', ...extra });
  res.end();
}

function readBody(req: IncomingMessage): Promise<Buffer | 'too_large'> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > OTLP_MAX_BODY_BYTES) {
        // Answer now; the rest is read and thrown away so the client still gets the 413.
        chunks.length = 0;
        resolve('too_large');
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

interface Totals {
  model: string | null;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number | null;
}

/** Sum one export's increments per model. */
function totalsByModel(points: readonly MetricPoint[], tracker: DeltaTracker): Totals[] {
  const byModel = new Map<string | null, Totals>();
  for (const p of points) {
    const d = tracker.delta(p);
    let t = byModel.get(p.model);
    if (!t) {
      t = { model: p.model, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: null };
      byModel.set(p.model, t);
    }
    switch (p.kind) {
      case 'cost':
        t.cost = (t.cost ?? 0) + d;
        break;
      case 'input':
        t.input += d;
        break;
      case 'output':
        t.output += d;
        break;
      case 'cacheRead':
        t.cacheRead += d;
        break;
      case 'cacheCreation':
        t.cacheWrite += d;
        break;
    }
  }
  return [...byModel.values()]
    .map((t) => ({
      ...t,
      input: Math.round(t.input),
      output: Math.round(t.output),
      cacheRead: Math.round(t.cacheRead),
      cacheWrite: Math.round(t.cacheWrite),
    }))
    .filter((t) => t.input + t.output + t.cacheRead + t.cacheWrite > 0 || (t.cost ?? 0) > 0);
}

/**
 * Loopback OTLP/HTTP metrics receiver (P0-B6, PLAN "Telemetry in").
 *
 * - Binds 127.0.0.1 on a random port; Host must be 127.0.0.1:<port> and requests with an
 *   Origin (browsers) are refused, so a web page cannot reach it through DNS rebinding.
 * - Every request needs a live lease's bearer token (compared in constant time), else 401.
 * - Only `POST /v1/metrics` with an uncompressed JSON body (`http/json`) up to 1 MB.
 * - Only Claude Code's cost and token counters are read; other metrics, and every attribute but
 *   the model and token type, are dropped unread. Logs and traces have no route at all.
 * - Rows go to usage_event as `source = 'otel'` on the lease's run. They sit beside the
 *   stream-json `result` rows and are never added to them: the ledger (P1-B5) reconciles.
 */
export async function startOtlpReceiver(options: OtlpReceiverOptions): Promise<OtlpReceiver> {
  const { db } = options;
  const engine = options.engine ?? 'claude';
  const newId = options.newId ?? randomUUID;
  const now = options.now ?? (() => new Date());
  const log = options.log ?? (() => undefined);
  const leases = new Set<LeaseState>();
  let port = 0;

  /** The lease whose token this is. Every live lease is compared, so timing says nothing. */
  const leaseFor = (header: string | undefined): LeaseState | null => {
    if (header === undefined || !header.startsWith('Bearer ')) return null;
    const given = digestOf(header.slice('Bearer '.length));
    let found: LeaseState | null = null;
    for (const lease of leases) {
      if (timingSafeEqual(given, lease.digest) && found === null) found = lease;
    }
    return found;
  };

  /** Store one export. Returns whether rows were written, and for which run. */
  const write = (lease: LeaseState, body: unknown): { runId: string | null } | null => {
    const totals = totalsByModel(readClaudeMetrics(body), lease.tracker);
    if (totals.length === 0) return null;
    const run =
      lease.runId === null
        ? undefined
        : (db.prepare('SELECT id, bot_id FROM run WHERE id = ?').get(lease.runId) as
            | { id: string; bot_id: string | null }
            | undefined);
    const insert = db.prepare(
      `INSERT INTO usage_event (id, run_id, bot_id, engine, model, source, input_tokens, output_tokens,
         cache_read_tokens, cache_write_tokens, cost_usd, created_at)
       VALUES (?, ?, ?, ?, ?, 'otel', ?, ?, ?, ?, ?, ?)`,
    );
    const stamp = now().toISOString();
    for (const t of totals) {
      insert.run(
        newId(),
        run?.id ?? null,
        run?.bot_id ?? null,
        engine,
        t.model,
        t.input,
        t.output,
        t.cacheRead,
        t.cacheWrite,
        t.cost,
        stamp,
      );
    }
    return { runId: run?.id ?? null };
  };

  const reject = (res: ServerResponse, status: number, extra: Record<string, string> = {}): void => {
    log({ event: 'otlp-rejected', status });
    sendStatus(res, status, extra);
  };

  const server = createServer((req, res) => {
    void (async () => {
      if (req.headers.host !== `127.0.0.1:${port}` || req.headers.origin !== undefined) {
        reject(res, 403);
        return;
      }
      const lease = leaseFor(req.headers.authorization);
      if (lease === null) {
        reject(res, 401, { 'www-authenticate': 'Bearer' });
        return;
      }
      if ((req.url ?? '').split('?')[0] !== METRICS_PATH) {
        reject(res, 404);
        return;
      }
      if (req.method !== 'POST') {
        reject(res, 405, { allow: 'POST' });
        return;
      }
      const type = (req.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase();
      const encoding = (req.headers['content-encoding'] ?? 'identity').trim().toLowerCase();
      if (type !== 'application/json' || encoding !== 'identity') {
        reject(res, 415);
        return;
      }
      const declared = Number(req.headers['content-length']);
      const body = declared > OTLP_MAX_BODY_BYTES ? 'too_large' : await readBody(req);
      if (body === 'too_large') {
        req.resume();
        reject(res, 413, { connection: 'close' });
        return;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(body.toString('utf8'));
      } catch {
        reject(res, 400);
        return;
      }
      // Revoked while the body was in flight: nothing more from that process.
      if (!leases.has(lease)) {
        reject(res, 401, { 'www-authenticate': 'Bearer' });
        return;
      }
      let written: { runId: string | null } | null;
      try {
        written = write(lease, parsed);
      } catch {
        log({ event: 'otlp-write-failed' });
        sendStatus(res, 500);
        return;
      }
      if (written !== null) {
        try {
          options.onUsage?.(written.runId);
        } catch {
          // The rows are stored; a failed rollup is redone at the next one.
        }
      }
      const text = '{}';
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) });
      res.end(text);
    })().catch(() => {
      if (!res.headersSent) sendStatus(res, 500);
      else res.destroy();
    });
  });

  await new Promise<void>((resolve, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', rejectListen);
      resolve();
    });
  });
  port = (server.address() as AddressInfo).port;
  const endpoint = `http://127.0.0.1:${port}`;

  return {
    port,
    endpoint,
    lease(): TelemetryLease {
      const token = randomBytes(32).toString('base64url');
      const state: LeaseState = { digest: digestOf(token), runId: null, tracker: new DeltaTracker() };
      leases.add(state);
      return {
        endpoint,
        token,
        setRun: (runId) => {
          state.runId = runId;
        },
        revoke: () => {
          leases.delete(state);
        },
      };
    },
    close: () =>
      new Promise<void>((resolve) => {
        leases.clear();
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
