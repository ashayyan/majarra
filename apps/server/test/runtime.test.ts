import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createKeyFileCipher, ensureKeyFile } from '../src/key-cipher.js';
import { openServerRuntime, type ServerRuntime } from '../src/runtime.js';
import { fakeOllama } from './fake-ollama.js';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const clean of cleanups.splice(0).reverse()) await clean();
});

async function open(): Promise<ServerRuntime> {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'majarra-rt-'));
  ensureKeyFile(path.join(dataDir, 'vault.key'));
  const runtime = await openServerRuntime({
    dbFile: path.join(dataDir, 'majarra.db'),
    cipher: createKeyFileCipher(path.join(dataDir, 'vault.key')),
    fetch: fakeOllama('ok').fetch,
  });
  cleanups.push(async () => {
    await runtime.idle();
    runtime.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  return runtime;
}

const later = { kind: 'once', at: '2099-01-01T00:00:00.000Z' } as const;

describe('server runtime', () => {
  it('shares one bot between routines that name it', async () => {
    const runtime = await open();
    const a = runtime.pushRoutine({ bot: { name: 'Morning', engine: 'ollama', model: 'qwen3:8b' }, routine: { name: 'A', prompt: 'x', schedule: later } });
    const b = runtime.pushRoutine({ bot: { name: 'morning', engine: 'ollama', model: 'llama3.2' }, routine: { name: 'B', prompt: 'y', schedule: later } });
    expect(a.id).not.toBe(b.id);
    const bots = runtime.db.prepare('SELECT model FROM bot WHERE archived_at IS NULL').all() as { model: string }[];
    expect(bots).toEqual([{ model: 'llama3.2' }]);
    expect(() =>
      runtime.pushRoutine({
        bot: { name: 'Morning', engine: 'ollama', model: 'mistral' },
        routine: { name: 'C', prompt: 'z', schedule: { kind: 'once', at: '2000-01-01T00:00:00.000Z' } },
      }),
    ).toThrow();
    expect(runtime.db.prepare('SELECT model FROM bot WHERE archived_at IS NULL').all()).toEqual([{ model: 'llama3.2' }]);
    runtime.deleteRoutine(a.id);
    expect(runtime.db.prepare('SELECT COUNT(*) AS n FROM bot WHERE archived_at IS NULL').get()).toEqual({ n: 1 });
  });

  it('rolls a paid run into the daily totals the routine cap reads', async () => {
    const runtime = await open();
    await runtime.putKey('openai', `sk-${'a1B2'.repeat(10)}`);
    const { id } = runtime.pushRoutine({
      bot: { name: 'Paid', engine: 'openai', model: 'gpt-4.1-mini' },
      routine: { name: 'Paid', prompt: 'x', schedule: later, capDaily: 1 },
    });
    runtime.runNow(id);
    await runtime.idle();
    const spent = runtime.db.prepare("SELECT cost_usd FROM cap_spend_daily WHERE scope = 'routine' AND scope_id = ?").get(id) as
      | { cost_usd: number }
      | undefined;
    expect(spent?.cost_usd).toBeGreaterThan(0);
  });
});
