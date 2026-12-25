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

async function open(fetch: typeof globalThis.fetch = fakeOllama('ok').fetch): Promise<ServerRuntime> {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'majarra-rt-'));
  ensureKeyFile(path.join(dataDir, 'vault.key'));
  const runtime = await openServerRuntime({
    dbFile: path.join(dataDir, 'majarra.db'),
    cipher: createKeyFileCipher(path.join(dataDir, 'vault.key')),
    fetch,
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
  it('a push that changes a shared bot reaches a routine that keeps its thread', async () => {
    const fake = fakeOllama('ok');
    const runtime = await open(fake.fetch);
    const { id } = runtime.pushRoutine({
      bot: { name: 'Morning', engine: 'ollama', model: 'qwen3:8b' },
      routine: { name: 'A', prompt: 'x', schedule: later, threadMode: 'same' },
    });
    runtime.runNow(id);
    await runtime.idle();
    runtime.pushRoutine({ bot: { name: 'Morning', engine: 'ollama', model: 'llama3.2' }, routine: { name: 'B', prompt: 'y', schedule: later } });
    runtime.runNow(id);
    await runtime.idle();
    expect(fake.calls.map((c) => (c.body as { model?: string }).model)).toEqual(['qwen3:8b', 'llama3.2']);
  });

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

  it("keeps the bot's daily budget and the routine's run choices", async () => {
    const runtime = await open();
    runtime.pushRoutine({
      bot: { name: 'Thrifty', engine: 'ollama', model: 'llama3.2', budgetDaily: 2.5 },
      routine: { name: 'T', prompt: 'x', schedule: later, catchUp: 'skip', threadMode: 'new' },
    });
    expect(runtime.db.prepare('SELECT budget_daily FROM bot WHERE archived_at IS NULL').all()).toEqual([{ budget_daily: 2.5 }]);
    expect(runtime.db.prepare('SELECT catch_up, thread_mode FROM routine').all()).toEqual([{ catch_up: 'skip', thread_mode: 'new' }]);
    expect(() =>
      runtime.pushRoutine({
        bot: { name: 'Thrifty', engine: 'ollama', model: 'llama3.2', budgetDaily: 9 },
        routine: { name: 'U', prompt: 'z', schedule: { kind: 'once', at: '2000-01-01T00:00:00.000Z' } },
      }),
    ).toThrow();
    expect(runtime.db.prepare('SELECT budget_daily FROM bot WHERE archived_at IS NULL').all()).toEqual([{ budget_daily: 2.5 }]);
  });

  it("a first message from the phone that the bot's cap refuses leaves no empty chat", async () => {
    const runtime = await open();
    runtime.pushRoutine({ bot: { name: 'Spent', engine: 'ollama', model: 'llama3.2', budgetDaily: 1 }, routine: { name: 'S', prompt: 'x', schedule: later } });
    runtime.db.exec('UPDATE bot SET budget_daily = 0');
    const { id } = runtime.db.prepare('SELECT id FROM bot').get() as { id: string };
    expect(() => runtime.startChat(id, 'Hello there')).toThrow();
    expect(runtime.chats()).toEqual([]);
    runtime.db.exec('UPDATE bot SET budget_daily = NULL');
    expect(runtime.startChat(id, 'Hello there')).not.toBeNull();
    expect(runtime.chats().map((c) => c.title)).toEqual(['Hello there']);
    await runtime.idle();
  });

  it('a chat that starts on the phone is not named after a key in its first message, nor after half of one', async () => {
    const runtime = await open();
    runtime.pushRoutine({ bot: { name: 'Phone', engine: 'ollama', model: 'llama3.2' }, routine: { name: 'P', prompt: 'x', schedule: later } });
    const { id } = runtime.db.prepare('SELECT id FROM bot').get() as { id: string };
    const key = ['gh', 'p_'].join('') + 'a1B2'.repeat(9);
    for (const text of [`Push it with ${key}`, `${'word '.repeat(9)}${key}`]) expect(runtime.startChat(id, text)).not.toBeNull();
    const titles = (runtime.db.prepare('SELECT title FROM thread ORDER BY rowid').all() as { title: string }[]).map((t) => t.title);
    expect(titles).toEqual(['Push it with [key]', `${'word '.repeat(9)}[key]`]);
    await runtime.idle();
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
