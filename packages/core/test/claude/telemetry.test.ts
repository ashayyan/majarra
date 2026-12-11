/**
 * P0-B6: the Claude adapter points every CLI process it starts at the loopback OTLP receiver,
 * with a token of that process's own, and tells the receiver which run the process is serving.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { claudeTelemetryEnv, CLAUDE_METRIC_EXPORT_INTERVAL_MS } from '../../src/engines/claude/claude-telemetry.js';
import { openDatabase, runMigrations } from '../../src/store/index.js';
import { startOtlpReceiver, type OtlpReceiver, type TelemetryLease, type TelemetrySink } from '../../src/telemetry/otlp-receiver.js';
import { collect } from '../contract/engine-contract.js';
import { closeReplayAdapters, replayAdapter } from './replay.js';

const lease = (token = 'tok_abc-123'): TelemetryLease => ({
  endpoint: 'http://127.0.0.1:4318',
  token,
  setRun: () => undefined,
  revoke: () => undefined,
});

describe('claudeTelemetryEnv', () => {
  it('turns on metrics only, over http/json, to the lease endpoint with its bearer token', () => {
    expect(claudeTelemetryEnv(lease())).toEqual({
      CLAUDE_CODE_ENABLE_TELEMETRY: '1',
      OTEL_METRICS_EXPORTER: 'otlp',
      OTEL_LOGS_EXPORTER: 'none',
      OTEL_TRACES_EXPORTER: 'none',
      OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json',
      OTEL_EXPORTER_OTLP_METRICS_PROTOCOL: 'http/json',
      OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:4318',
      OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: 'http://127.0.0.1:4318/v1/metrics',
      OTEL_EXPORTER_OTLP_HEADERS: 'Authorization=Bearer tok_abc-123',
      OTEL_EXPORTER_OTLP_METRICS_HEADERS: 'Authorization=Bearer tok_abc-123',
      OTEL_EXPORTER_OTLP_COMPRESSION: 'none',
      OTEL_EXPORTER_OTLP_METRICS_COMPRESSION: 'none',
      OTEL_METRIC_EXPORT_INTERVAL: String(CLAUDE_METRIC_EXPORT_INTERVAL_MS),
      OTEL_LOG_USER_PROMPTS: '0',
      OTEL_LOG_TOOL_DETAILS: '0',
      OTEL_LOG_TOOL_CONTENT: '0',
      OTEL_LOG_ASSISTANT_RESPONSES: '0',
      OTEL_LOG_RAW_API_BODIES: '0',
      OTEL_METRICS_INCLUDE_ACCOUNT_UUID: 'false',
    });
  });
});

type Db = ReturnType<typeof openDatabase>;

let dir: string;
let envLog: string;
let argvLog: string;
let db: Db;
let receiver: OtlpReceiver;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'majarra-otel-'));
  envLog = join(dir, 'env.jsonl');
  argvLog = join(dir, 'argv.jsonl');
  db = openDatabase(':memory:');
  runMigrations(db);
  db.exec(`INSERT INTO thread (id, title, created_at, updated_at) VALUES ('t1', 'x', 'a', 'a')`);
  for (const id of ['run-1', 'run-2']) {
    db.exec(`INSERT INTO run (id, thread_id, engine, status, started_at) VALUES ('${id}', 't1', 'claude', 'running', 'a')`);
  }
  receiver = await startOtlpReceiver({ db });
});

afterEach(async () => {
  await closeReplayAdapters();
  await receiver.close();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const readLog = <T>(file: string): T[] =>
  existsSync(file)
    ? readFileSync(file, 'utf8')
        .split('\n')
        .filter((l) => l.length > 0)
        .map((l) => JSON.parse(l) as T)
    : [];

/** A sink that records what the adapter did with each lease. */
function recordingSink(inner: TelemetrySink): { sink: TelemetrySink; runs: (string | null)[]; revoked: string[]; tokens: string[] } {
  const runs: (string | null)[] = [];
  const revoked: string[] = [];
  const tokens: string[] = [];
  return {
    runs,
    revoked,
    tokens,
    sink: {
      lease() {
        const l = inner.lease();
        tokens.push(l.token);
        return {
          endpoint: l.endpoint,
          token: l.token,
          setRun: (runId) => {
            runs.push(runId);
            l.setRun(runId);
          },
          revoke: () => {
            revoked.push(l.token);
            l.revoke();
          },
        };
      },
    },
  };
}

async function waitFor<T>(read: () => T, ok: (v: T) => boolean, ms = 3_000): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const v = read();
    if (ok(v) || Date.now() > until) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
}

const otelRows = (): { run_id: string | null; input_tokens: number; cost_usd: number | null }[] =>
  db
    .prepare(`SELECT run_id, input_tokens, cost_usd FROM usage_event WHERE source = 'otel' ORDER BY rowid`)
    .all() as unknown as { run_id: string | null; input_tokens: number; cost_usd: number | null }[];

describe('ClaudeAdapter with telemetry', () => {
  it('spawns the CLI with the receiver endpoint and its own token, never in argv', async () => {
    const rec = recordingSink(receiver);
    const engine = replayAdapter({
      telemetry: rec.sink,
      env: { MAJARRA_REPLAY_ENV_LOG: envLog, MAJARRA_REPLAY_ARGV_LOG: argvLog },
    });
    await collect(engine, 'echo', { runId: 'run-1', threadId: 'a' });
    await collect(engine, 'echo', { runId: 'run-2', threadId: 'b' });
    const envs = readLog<{ env: Record<string, string> }>(envLog).map((l) => l.env);
    expect(envs).toHaveLength(2);
    expect(rec.tokens).toHaveLength(2);
    expect(rec.tokens[0]).not.toBe(rec.tokens[1]);
    envs.forEach((env, i) => {
      expect(env['CLAUDE_CODE_ENABLE_TELEMETRY']).toBe('1');
      expect(env['OTEL_EXPORTER_OTLP_METRICS_ENDPOINT']).toBe(`${receiver.endpoint}/v1/metrics`);
      expect(env['OTEL_EXPORTER_OTLP_HEADERS']).toBe(`Authorization=Bearer ${rec.tokens[i] ?? ''}`);
      expect(env['OTEL_LOGS_EXPORTER']).toBe('none');
    });
    const argv = readFileSync(argvLog, 'utf8');
    for (const t of rec.tokens) expect(argv).not.toContain(t);
  });

  it('attributes a warm process metrics to its current run and revokes the token when it ends', async () => {
    const rec = recordingSink(receiver);
    const engine = replayAdapter({ telemetry: rec.sink });
    await collect(engine, 'echo', { runId: 'run-1', threadId: 't' });
    await waitFor(otelRows, (r) => r.length >= 1);
    await collect(engine, 'echo', { runId: 'run-2', threadId: 't' });
    const got = await waitFor(otelRows, (r) => r.length >= 2);
    expect(rec.tokens).toHaveLength(1);
    expect(rec.runs).toEqual(['run-1', 'run-2']);
    // Cumulative counters from the one process, split into each turn's share.
    expect(got.map((r) => [r.run_id, r.input_tokens])).toEqual([
      ['run-1', 2],
      ['run-2', 2],
    ]);
    expect(got[1]?.cost_usd).toBeCloseTo(got[0]?.cost_usd ?? -1, 10);
    expect(rec.revoked).toEqual([]);
    await engine.closeAll();
    await waitFor(() => rec.revoked, (r) => r.length === 1);
    expect(rec.revoked).toEqual(rec.tokens);
  });

  it('leaves the environment alone without a sink', async () => {
    const engine = replayAdapter({ env: { MAJARRA_REPLAY_ENV_LOG: envLog } });
    await collect(engine, 'echo', { runId: 'run-1' });
    const [first] = readLog<{ env: Record<string, string> }>(envLog);
    expect(first?.env['OTEL_EXPORTER_OTLP_METRICS_ENDPOINT']).toBeUndefined();
  });
});
