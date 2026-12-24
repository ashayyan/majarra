/** A deleted chat: every engine lets go of what it kept of it, and every wrapper passes the word on. */
import { afterEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent } from '@majarra/shared';
import { withWorktreeTurns } from '../../src/coding/worktree-turns.js';
import type { AcpStoredSession } from '../../src/engines/acp/acp-engine.js';
import { OpenAiCompatEngine } from '../../src/engines/api/openai-compat.js';
import { SqliteCodexState } from '../../src/engines/codex/sqlite-codex-state.js';
import { DevinEngine } from '../../src/engines/devin/devin-engine.js';
import { EngineRouter } from '../../src/engines/engine-router.js';
import { FakeEngine } from '../../src/engines/fake-engine.js';
import type { EngineAdapter } from '../../src/engines/types.js';
import { MachineEngines } from '../../src/machines/machine-engines.js';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { closeFakeAcpEngines, fakeAcpEngine } from '../acp/fake-acp.js';
import { fakeFetch } from '../api/recorded.js';
import { closeReplayAdapters, replayAdapter } from '../claude/replay.js';
import { closeFakeCodex, fakeCodex, methods } from '../codex/harness.js';
import { collect } from '../contract/engine-contract.js';
import { fakeDevin, KEY, SESSION, type FakeDevinOptions } from '../devin/devin-recorded.js';

afterEach(async () => {
  await Promise.all([closeFakeAcpEngines(), closeReplayAdapters(), closeFakeCodex()]);
});

/** Devin with a fake of its own behind every session, as `fakeDevin` holds one at a time. */
function devin(): DevinEngine {
  const states: FakeDevinOptions['states'] = ['One.', 'Two.', 'Three.'].flatMap((text) => [
    { status: 'running', status_detail: 'working', say: [text] },
    { status: 'running', status_detail: 'waiting_for_user' },
  ]);
  const sessions: ReturnType<typeof fakeDevin>[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (init?.method === 'POST' && url.endsWith('/sessions')) sessions.push(fakeDevin({ states }));
    const n = Number(/devin-(\d+)/.exec(url)?.[1] ?? sessions.length - 1);
    const answer = await (sessions[n] ?? fakeDevin({ states })).fetch(url.replace(/devin-\d+/, SESSION), init);
    return new Response((await answer.text()).replaceAll(SESSION, `devin-${n}`), { status: answer.status, headers: answer.headers });
  };
  return new DevinEngine({ apiKey: async () => KEY, fetch, sleep: () => new Promise((r) => setImmediate(r)) });
}
const api = (): OpenAiCompatEngine =>
  new OpenAiCompatEngine({
    id: 'openai',
    provider: { id: 'openai', baseUrl: 'https://api.openai.com/v1', place: 'cloud', apiKey: async () => 'sk-test', defaultModel: 'gpt-5.5', billing: 'list_price' },
    fetch: fakeFetch('openai'),
  });

const ENGINES: [string, () => EngineAdapter][] = [
  ['claude', () => replayAdapter()],
  ['codex', () => fakeCodex().engine],
  ['acp', () => fakeAcpEngine({ env: { FAKE_ACP_LOAD_SESSION: '1' } })],
  ['api', api],
  ['devin', devin],
];

/** One turn; true when the engine started it from nothing, so it held nothing of the chat. */
async function startedOver(engine: EngineAdapter, threadId: string): Promise<boolean> {
  let rebuilt = false;
  const events = await collect(engine, 'plain', {
    threadId,
    request: {
      recoveryPrompt: (p) => {
        rebuilt = true;
        return p;
      },
    },
  });
  expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  return rebuilt;
}

describe.each(ENGINES)('%s', (_name, make) => {
  it('starts from nothing after the chat was forgotten, a room member of it too, and keeps the others', async () => {
    const engine = make();
    for (const id of ['t', 't:noor', 'tea']) expect(await startedOver(engine, id)).toBe(true);
    for (const id of ['t', 't:noor', 'tea']) expect(await startedOver(engine, id)).toBe(false);
    await engine.forgetThread?.('t');
    expect(await startedOver(engine, 't')).toBe(true);
    expect(await startedOver(engine, 't:noor')).toBe(true);
    expect(await startedOver(engine, 'tea')).toBe(false);
  });

  it('leaves a running turn alone and forgets the chat when it ends', async () => {
    const engine = make();
    let forgotten = false;
    let whileRunning: boolean | undefined;
    const events = await collect(engine, 'plain', {
      threadId: 't',
      onEvent: async (e: EngineEvent) => {
        if (e.seq !== 0) return;
        void engine.forgetThread?.('t').then(() => (forgotten = true));
        await new Promise((r) => setImmediate(r));
        whileRunning = forgotten;
      },
    });
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    expect(whileRunning).toBe(false);
    for (let i = 0; i < 400 && !forgotten; i += 1) await new Promise((r) => setTimeout(r, 5));
    expect(forgotten).toBe(true);
    expect(await startedOver(engine, 't')).toBe(true);
  });

  it('has nothing to do for a chat it never saw', async () => {
    await expect(make().forgetThread?.('nobody')).resolves.toBeUndefined();
  });
});

describe('what was saved to go on later', () => {
  it("Codex's saved thread is gone, so nothing resumes it", async () => {
    const db: DatabaseSync = openDatabase(':memory:');
    runMigrations(db);
    const threadId = new ThreadStore(db).create({ title: 't' }).id;
    const state = new SqliteCodexState(db);
    const first = fakeCodex({ state });
    await collect(first.engine, 'plain', { threadId });
    expect(state.getThread(threadId)).toBeDefined();
    await first.engine.forgetThread(threadId);
    expect(state.getThread(threadId)).toBeUndefined();
    const second = fakeCodex({ state });
    await collect(second.engine, 'plain', { threadId });
    expect(methods(second)).not.toContain('thread/resume');
    db.close();
  });

  it("an ACP agent's saved session is gone, also one from before a restart", async () => {
    const kept = new Map<string, AcpStoredSession>([['t', { sessionId: 'old', fingerprint: 'x' }]]);
    const engine = fakeAcpEngine({ sessionStore: { get: (t) => kept.get(t), set: (t, s) => void kept.set(t, s), delete: (t) => void kept.delete(t) } });
    await engine.forgetThread('t');
    expect(kept.size).toBe(0);
  });
});

it('the fake engine forgets too', async () => {
  const engine = new FakeEngine();
  const recall = async (threadId: string): Promise<string> =>
    (await collect(engine, 'recall', { threadId })).map((e) => (e.type === 'text_delta' ? e.text : '')).join('');
  const nothing = await recall('fresh');
  await collect(engine, 'plain', { threadId: 't' });
  expect(await recall('t')).not.toBe(nothing);
  await engine.forgetThread('t');
  expect(await recall('t')).toBe(nothing);
});

/** An engine that notes what it was told to forget. */
class Noting extends FakeEngine {
  readonly forgot: string[] = [];
  override forgetThread(threadId: string): Promise<void> {
    this.forgot.push(threadId);
    return super.forgetThread(threadId);
  }
}

describe('the wrappers', () => {
  it('the router tells every engine it built and every profile, and builds none for it', async () => {
    const claude = new Noting();
    const codex = new Noting();
    const profile = new Noting();
    let built = 0;
    const router = new EngineRouter({
      defaultEngine: 'claude',
      engines: { claude, codex: () => codex, openai: () => ((built += 1), new Noting()) },
      profileEngine: () => profile,
    });
    await collect(router, 'plain', { threadId: 't', request: { engine: 'codex' } });
    await collect(router, 'plain', { threadId: 't', request: { account: { id: 'a', profileDir: '/work' } } });
    await router.forgetThread('t');
    expect([claude.forgot, codex.forgot, profile.forgot]).toEqual([['t'], ['t'], ['t']]);
    expect(built).toBe(0);
  });

  it('one engine that fails does not keep the others from forgetting', async () => {
    const codex = new Noting();
    const claude = new (class extends FakeEngine {
      override forgetThread = (): Promise<void> => Promise.reject(new Error('gone'));
    })();
    await new EngineRouter({ defaultEngine: 'claude', engines: { claude, codex } }).forgetThread('t');
    expect(codex.forgot).toEqual(['t']);
  });

  it('a chat with its own copy of the project passes it on', async () => {
    const engine = new Noting();
    await withWorktreeTurns(engine, { turnStarted: () => Promise.resolve() }).forgetThread?.('t');
    expect(engine.forgot).toEqual(['t']);
  });

  it('every machine the chat may have run on is told', async () => {
    const local = new Noting();
    const there = new Noting();
    let machine: { id: string; name: string; kind: 'wsl'; distro: string } | null = { id: 'm1', name: 'Linux', kind: 'wsl', distro: 'Ubuntu' };
    const engines = new MachineEngines({ local, build: () => there, machineOf: () => machine as never });
    await collect(engines, 'plain', { threadId: 't' });
    machine = null;
    await engines.forgetThread('t');
    expect([local.forgot, there.forgot]).toEqual([['t'], ['t']]);
  });
});
