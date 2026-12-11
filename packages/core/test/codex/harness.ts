import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CodexEngine, type CodexEngineOptions } from '../../src/engines/codex/codex-engine.js';

/** Node script that plays `codex app-server` over the real stdio JSON-RPC protocol. */
export const FAKE_APP_SERVER = fileURLToPath(new URL('../fixtures/codex/fake-codex-app-server.mjs', import.meta.url));

const made = new Set<CodexEngine>();

export interface FakeCodex {
  readonly engine: CodexEngine;
  /** Every message the fake app-server received so far, with the pid that received it. */
  readonly received: () => { pid: number; msg: { id?: number | string; method?: string; params?: unknown; result?: unknown; error?: unknown } }[];
  readonly logs: { kind: string }[];
}

/** A CodexEngine over the fake app-server, logging what the server received to a temp file. */
export function fakeCodex(options: Partial<CodexEngineOptions> & { fakeEnv?: Record<string, string> } = {}): FakeCodex {
  const dir = mkdtempSync(path.join(tmpdir(), 'majarra-codex-'));
  const logFile = path.join(dir, 'received.jsonl');
  const logs: { kind: string }[] = [];
  const { fakeEnv, ...rest } = options;
  const engine = new CodexEngine({
    command: process.execPath,
    commandPrefixArgs: [FAKE_APP_SERVER],
    log: (entry) => logs.push(entry),
    ...rest,
    env: { FAKE_CODEX_LOG: logFile, ...fakeEnv, ...rest.env },
  });
  made.add(engine);
  return {
    engine,
    logs,
    received: () =>
      existsSync(logFile)
        ? readFileSync(logFile, 'utf8')
            .split('\n')
            .filter((l) => l.trim().length > 0)
            .map((l) => JSON.parse(l) as ReturnType<FakeCodex['received']>[number])
        : [],
  };
}

/** Engines keep their app-server warm; tests close every one they started. */
export async function closeFakeCodex(): Promise<void> {
  const engines = [...made];
  made.clear();
  await Promise.all(engines.map((e) => e.closeAll()));
}

export const methods = (fake: FakeCodex): string[] => fake.received().flatMap((r) => (r.msg.method ? [r.msg.method] : []));
