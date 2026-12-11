/**
 * P0-B6: loopback OTLP/HTTP receiver. Claude Code exports its cost and token counters here as
 * OTLP JSON; valid datapoints land in usage_event with source 'otel', on the run the token's
 * process is serving.
 */
import { request } from 'node:http';
import { networkInterfaces } from 'node:os';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, runMigrations } from '../../src/store/index.js';
import {
  OTLP_MAX_BODY_BYTES,
  startOtlpReceiver,
  type OtlpLogEntry,
  type OtlpReceiver,
  type TelemetryLease,
} from '../../src/telemetry/otlp-receiver.js';

type Db = ReturnType<typeof openDatabase>;

interface Reply {
  status: number;
  body: string;
}

function post(
  port: number,
  path: string,
  body: string | Buffer,
  headers: Record<string, string> = {},
  method = 'POST',
  host = '127.0.0.1',
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host, port, path, method, headers: { 'content-type': 'application/json', ...headers } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

const auth = (lease: TelemetryLease): Record<string, string> => ({ authorization: `Bearer ${lease.token}` });

type Attr = { key: string; value: { stringValue?: string; intValue?: string | number } };
const attrs = (o: Record<string, string>): Attr[] =>
  Object.entries(o).map(([key, v]) => ({ key, value: { stringValue: v } }));

const CUMULATIVE = 2;
const DELTA = 1;

interface Point {
  readonly metric: 'claude_code.cost.usage' | 'claude_code.token.usage' | string;
  readonly value: number;
  readonly attributes?: Record<string, string>;
  readonly temporality?: number;
  readonly asInt?: boolean;
}

/** An OTLP ExportMetricsServiceRequest as Claude Code's http/json exporter sends it. */
function exportBody(points: readonly Point[], extraAttrs: Record<string, string> = {}): string {
  return JSON.stringify({
    resourceMetrics: [
      {
        resource: { attributes: attrs({ 'service.name': 'claude-code', 'user.email': 'someone@example.com' }) },
        scopeMetrics: [
          {
            scope: { name: 'com.anthropic.claude_code', version: '2.1.345' },
            metrics: points.map((p) => ({
              name: p.metric,
              unit: p.metric === 'claude_code.cost.usage' ? 'USD' : 'tokens',
              sum: {
                aggregationTemporality: p.temporality ?? CUMULATIVE,
                isMonotonic: true,
                dataPoints: [
                  {
                    attributes: attrs({ 'session.id': 'sess-1', ...extraAttrs, ...p.attributes }),
                    startTimeUnixNano: '1765400000000000000',
                    timeUnixNano: '1765400005000000000',
                    ...(p.asInt ? { asInt: String(p.value) } : { asDouble: p.value }),
                  },
                ],
              },
            })),
          },
        ],
      },
    ],
  });
}

const cost = (value: number, model = 'claude-sonnet-4-5', temporality?: number): Point => ({
  metric: 'claude_code.cost.usage',
  value,
  attributes: { model },
  ...(temporality !== undefined && { temporality }),
});
const tokens = (type: string, value: number, model = 'claude-sonnet-4-5', temporality?: number): Point => ({
  metric: 'claude_code.token.usage',
  value,
  attributes: { type, model },
  asInt: true,
  ...(temporality !== undefined && { temporality }),
});

interface Row {
  run_id: string | null;
  bot_id: string | null;
  engine: string;
  model: string | null;
  source: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  cost_usd: number | null;
  purpose: string;
}

const rows = (db: Db): Row[] =>
  db
    .prepare(
      `SELECT run_id, bot_id, engine, model, source, input_tokens, output_tokens, cache_read_tokens,
              cache_write_tokens, cost_usd, purpose FROM usage_event ORDER BY created_at, rowid`,
    )
    .all() as unknown as Row[];

function setupDb(): Db {
  const db = openDatabase(':memory:');
  runMigrations(db);
  db.exec(`INSERT INTO thread (id, title, created_at, updated_at) VALUES ('t1', 'x', 'a', 'a')`);
  db.exec(`INSERT INTO bot (id, name, avatar, engine, created_at, updated_at) VALUES ('b1', 'Suhail', 's', 'claude', 'a', 'a')`);
  for (const id of ['r1', 'r2']) {
    db.exec(
      `INSERT INTO run (id, thread_id, bot_id, engine, status, started_at) VALUES ('${id}', 't1', 'b1', 'claude', 'running', 'a')`,
    );
  }
  return db;
}

let db: Db;
let receiver: OtlpReceiver;
let logged: OtlpLogEntry[];

beforeEach(async () => {
  db = setupDb();
  logged = [];
  let n = 0;
  receiver = await startOtlpReceiver({
    db,
    newId: () => `u${(n += 1)}`,
    now: () => new Date('2026-12-11T10:00:00.000Z'),
    log: (e) => logged.push(e),
  });
});

afterEach(async () => {
  await receiver.close();
  db.close();
});

describe('OtlpReceiver transport', () => {
  it('binds 127.0.0.1 only, on a random port', async () => {
    expect(receiver.port).toBeGreaterThan(0);
    expect(receiver.endpoint).toBe(`http://127.0.0.1:${receiver.port}`);
    const other = Object.values(networkInterfaces())
      .flat()
      .find((i) => i && i.family === 'IPv4' && !i.internal);
    if (other) {
      await expect(post(receiver.port, '/v1/metrics', '{}', {}, 'POST', other.address)).rejects.toThrow();
    }
  });

  it('answers 401 without a token', async () => {
    const reply = await post(receiver.port, '/v1/metrics', exportBody([cost(0.01)]));
    expect(reply.status).toBe(401);
    expect(rows(db)).toEqual([]);
  });

  it('answers 401 for a wrong token, and for a revoked one', async () => {
    const lease = receiver.lease();
    lease.setRun('r1');
    const wrong = await post(receiver.port, '/v1/metrics', exportBody([cost(0.01)]), {
      authorization: `Bearer ${lease.token.slice(0, -1)}x`,
    });
    expect(wrong.status).toBe(401);
    const noBearer = await post(receiver.port, '/v1/metrics', exportBody([cost(0.01)]), { authorization: lease.token });
    expect(noBearer.status).toBe(401);
    lease.revoke();
    const revoked = await post(receiver.port, '/v1/metrics', exportBody([cost(0.01)]), auth(lease));
    expect(revoked.status).toBe(401);
    expect(rows(db)).toEqual([]);
  });

  it('accepts only POST /v1/metrics: other paths are 404', async () => {
    const lease = receiver.lease();
    for (const path of ['/v1/logs', '/v1/traces', '/', '/v1/metrics/x']) {
      expect((await post(receiver.port, path, '{}', auth(lease))).status).toBe(404);
    }
    expect((await post(receiver.port, '/v1/metrics', '', auth(lease), 'GET')).status).toBe(405);
  });

  it('answers 413 for a body over the limit', async () => {
    const lease = receiver.lease();
    const big = Buffer.alloc(OTLP_MAX_BODY_BYTES + 1, 0x20);
    // The receiver answers 413 and closes without reading the rest. Windows then resets the
    // socket while the client is still sending, so the client may see ECONNRESET instead of the
    // 413: both are a refusal. What must hold either way is that nothing was stored.
    const reply = await post(receiver.port, '/v1/metrics', big, auth(lease)).catch((e: NodeJS.ErrnoException) => e);
    if (reply instanceof Error) expect(['ECONNRESET', 'EPIPE']).toContain(reply.code);
    else expect(reply.status).toBe(413);
    expect(rows(db)).toEqual([]);
  });

  it('answers 400 for a body that is not JSON', async () => {
    const lease = receiver.lease();
    expect((await post(receiver.port, '/v1/metrics', '{nope', auth(lease))).status).toBe(400);
  });

  it('answers 415 for protobuf or compressed bodies', async () => {
    const lease = receiver.lease();
    const proto = await post(receiver.port, '/v1/metrics', 'x', { ...auth(lease), 'content-type': 'application/x-protobuf' });
    expect(proto.status).toBe(415);
    const gz = await post(receiver.port, '/v1/metrics', '{}', { ...auth(lease), 'content-encoding': 'gzip' });
    expect(gz.status).toBe(415);
  });

  it('refuses browsers and other Host names (DNS rebinding)', async () => {
    const lease = receiver.lease();
    const origin = await post(receiver.port, '/v1/metrics', '{}', { ...auth(lease), origin: 'https://evil.example' });
    expect(origin.status).toBe(403);
    const host = await post(receiver.port, '/v1/metrics', '{}', { ...auth(lease), host: 'evil.example' });
    expect(host.status).toBe(403);
  });

  it('never logs the token', async () => {
    const lease = receiver.lease();
    await post(receiver.port, '/v1/metrics', '{nope', auth(lease));
    await post(receiver.port, '/v1/metrics', '{}', { authorization: `Bearer ${lease.token}z` });
    await post(receiver.port, '/v1/logs', '{}', auth(lease));
    expect(logged.length).toBeGreaterThan(0);
    expect(JSON.stringify(logged)).not.toContain(lease.token);
  });
});

describe('OtlpReceiver ledger rows', () => {
  it('writes a valid export to usage_event with source otel, on the lease run and its bot', async () => {
    const lease = receiver.lease();
    lease.setRun('r1');
    const reply = await post(
      receiver.port,
      '/v1/metrics',
      exportBody([cost(0.0123), tokens('input', 10), tokens('output', 20), tokens('cacheRead', 300), tokens('cacheCreation', 40)]),
      auth(lease),
    );
    expect(reply.status).toBe(200);
    expect(JSON.parse(reply.body)).toEqual({});
    expect(rows(db)).toEqual([
      {
        run_id: 'r1',
        bot_id: 'b1',
        engine: 'claude',
        model: 'claude-sonnet-4-5',
        source: 'otel',
        input_tokens: 10,
        output_tokens: 20,
        cache_read_tokens: 300,
        cache_write_tokens: 40,
        cost_usd: 0.0123,
        purpose: 'foreground',
      },
    ]);
  });

  it('turns cumulative sums into deltas per series', async () => {
    const lease = receiver.lease();
    lease.setRun('r1');
    await post(receiver.port, '/v1/metrics', exportBody([cost(0.01), tokens('input', 100)]), auth(lease));
    // The same totals again (nothing happened since): no new row.
    await post(receiver.port, '/v1/metrics', exportBody([cost(0.01), tokens('input', 100)]), auth(lease));
    lease.setRun('r2');
    await post(receiver.port, '/v1/metrics', exportBody([cost(0.025), tokens('input', 160)]), auth(lease));
    const got = rows(db).map((r) => ({ run: r.run_id, input: r.input_tokens, cost: r.cost_usd }));
    expect(got).toHaveLength(2);
    expect(got[0]).toEqual({ run: 'r1', input: 100, cost: 0.01 });
    expect(got[1]?.run).toBe('r2');
    expect(got[1]?.input).toBe(60);
    expect(got[1]?.cost).toBeCloseTo(0.015, 10);
  });

  it('keeps series apart by attributes (model, token type, other labels)', async () => {
    const lease = receiver.lease();
    lease.setRun('r1');
    await post(
      receiver.port,
      '/v1/metrics',
      exportBody([cost(0.01, 'claude-sonnet-4-5'), cost(0.002, 'claude-haiku-4-5'), tokens('input', 5, 'claude-haiku-4-5')]),
      auth(lease),
    );
    await post(
      receiver.port,
      '/v1/metrics',
      exportBody([cost(0.01, 'claude-sonnet-4-5'), cost(0.003, 'claude-haiku-4-5'), tokens('input', 7, 'claude-haiku-4-5')]),
      auth(lease),
    );
    const got = rows(db).map((r) => [r.model, r.input_tokens, r.cost_usd]);
    expect(got).toHaveLength(3);
    expect(got[0]).toEqual(['claude-sonnet-4-5', 0, 0.01]);
    expect(got[1]).toEqual(['claude-haiku-4-5', 5, 0.002]);
    expect(got[2]?.[0]).toBe('claude-haiku-4-5');
    expect(got[2]?.[1]).toBe(2);
    expect(got[2]?.[2]).toBeCloseTo(0.001, 10);
  });

  it('keeps each lease its own series state', async () => {
    const a = receiver.lease();
    const b = receiver.lease();
    a.setRun('r1');
    b.setRun('r2');
    await post(receiver.port, '/v1/metrics', exportBody([tokens('input', 100)]), auth(a));
    await post(receiver.port, '/v1/metrics', exportBody([tokens('input', 100)]), auth(b));
    expect(rows(db).map((r) => [r.run_id, r.input_tokens])).toEqual([
      ['r1', 100],
      ['r2', 100],
    ]);
  });

  it('adds delta datapoints as they come', async () => {
    const lease = receiver.lease();
    lease.setRun('r1');
    await post(receiver.port, '/v1/metrics', exportBody([tokens('output', 30, undefined, DELTA)]), auth(lease));
    await post(receiver.port, '/v1/metrics', exportBody([tokens('output', 30, undefined, DELTA)]), auth(lease));
    expect(rows(db).map((r) => r.output_tokens)).toEqual([30, 30]);
  });

  it('treats a cumulative total below the last one as a restarted counter', async () => {
    const lease = receiver.lease();
    lease.setRun('r1');
    await post(receiver.port, '/v1/metrics', exportBody([tokens('input', 100)]), auth(lease));
    await post(receiver.port, '/v1/metrics', exportBody([tokens('input', 40)]), auth(lease));
    expect(rows(db).map((r) => r.input_tokens)).toEqual([100, 40]);
  });

  it('drops other metrics, negative or non-numeric values, and stores no attribute but the model', async () => {
    const lease = receiver.lease();
    lease.setRun('r1');
    const reply = await post(
      receiver.port,
      '/v1/metrics',
      exportBody(
        [
          { metric: 'claude_code.lines_of_code.count', value: 12 },
          { metric: 'claude_code.cost.usage', value: -1, attributes: { model: 'm' } },
          tokens('input', 9),
        ],
        { 'user.prompt': 'secret prompt text' },
      ),
      auth(lease),
    );
    expect(reply.status).toBe(200);
    expect(rows(db)).toHaveLength(1);
    expect(rows(db)[0]?.input_tokens).toBe(9);
    const dump = JSON.stringify(db.prepare('SELECT * FROM usage_event').all());
    expect(dump).not.toContain('secret prompt text');
    expect(dump).not.toContain('someone@example.com');
  });

  it('stores no model name that is not a plain identifier', async () => {
    const lease = receiver.lease();
    lease.setRun('r1');
    await post(receiver.port, '/v1/metrics', exportBody([tokens('input', 1, 'hello world, this is text')]), auth(lease));
    expect(rows(db)[0]?.model).toBeNull();
  });

  it('writes rows with no run before the first turn, and none for an empty export', async () => {
    const lease = receiver.lease();
    expect((await post(receiver.port, '/v1/metrics', JSON.stringify({}), auth(lease))).status).toBe(200);
    await post(receiver.port, '/v1/metrics', exportBody([tokens('input', 3)]), auth(lease));
    expect(rows(db).map((r) => [r.run_id, r.bot_id, r.input_tokens])).toEqual([[null, null, 3]]);
  });

  it('tells the ledger which run got rows (P1-B5), only when rows were written', async () => {
    const told: (string | null)[] = [];
    const other = await startOtlpReceiver({
      db,
      onUsage: (runId) => {
        told.push(runId);
        throw new Error('ledger down');
      },
    });
    try {
      const lease = other.lease();
      expect((await post(other.port, '/v1/metrics', JSON.stringify({}), auth(lease))).status).toBe(200);
      lease.setRun('r2');
      const reply = await post(other.port, '/v1/metrics', exportBody([cost(0.01)]), auth(lease));
      // A failing hook never turns a stored export into an error for the CLI.
      expect(reply.status).toBe(200);
      expect(told).toEqual(['r2']);
      expect(rows(db)).toHaveLength(1);
    } finally {
      await other.close();
    }
  });

  it('closes and then refuses connections', async () => {
    const { port } = receiver;
    await receiver.close();
    await expect(post(port, '/v1/metrics', '{}')).rejects.toThrow();
  });
});
