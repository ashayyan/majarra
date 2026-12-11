import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AcpEngine, type AcpEngineOptions } from '../../src/engines/acp/acp-engine.js';

/** Node script speaking ACP v1 over stdio with scripted turns (test/fixtures/acp). */
export const FAKE_ACP = fileURLToPath(new URL('../fixtures/acp/fake-acp-agent.mjs', import.meta.url));

const made = new Set<AcpEngine>();

export function fakeAcpEngine(options: Partial<AcpEngineOptions> = {}): AcpEngine {
  const engine = new AcpEngine({ command: process.execPath, args: [FAKE_ACP], ...options });
  made.add(engine);
  return engine;
}

export async function closeFakeAcpEngines(): Promise<void> {
  const engines = [...made];
  made.clear();
  await Promise.all(engines.map((e) => e.closeAll()));
}

/** Lines the fake agent read from stdin (FAKE_ACP_LOG), parsed. */
export function readAgentLog(file: string): { pid: number; msg: Record<string, unknown> }[] {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  return text
    .split('\n')
    .filter((l) => l.length > 0)
    .map((l) => JSON.parse(l) as { pid: number; line: string })
    .filter((e) => e.line.trim().length > 0)
    .map((e) => ({ pid: e.pid, msg: JSON.parse(e.line) as Record<string, unknown> }));
}
