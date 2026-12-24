/** The model an ACP agent really answers with: the one asked for, by the agent's own choice list, or no turn at all. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { EngineEvent } from '@majarra/shared';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { collect, type CollectOptions } from '../contract/engine-contract.js';
import { closeFakeAcpEngines, fakeAcpEngine, readAgentLog } from './fake-acp.js';

let dir = '';
let log = '';
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'majarra-acp-model-'));
  log = path.join(dir, 'stdin.log');
});
afterEach(async () => {
  await closeFakeAcpEngines();
  rmSync(dir, { recursive: true, force: true });
});

type Offers = 'config' | 'groups' | 'list' | '';
const engineWith = (offers: Offers, options: Parameters<typeof fakeAcpEngine>[0] = {}, env: Record<string, string> = {}) =>
  fakeAcpEngine({ ...options, env: { FAKE_ACP_LOG: log, FAKE_ACP_MODELS: offers, ...env } });
/** The calls after initialize, by name, with what they chose. */
const calls = (): string[] =>
  readAgentLog(log).flatMap(({ msg }) => {
    const p = (msg['params'] ?? {}) as Record<string, unknown>;
    if (msg['method'] === 'session/set_config_option') return [`set ${String(p['configId'])}=${String(p['value'])}`];
    if (msg['method'] === 'session/set_model') return [`model ${String(p['modelId'])}`];
    return msg['method'] === 'session/prompt' ? ['prompt'] : [];
  });
const PLAIN_ERROR = { type: 'error', code: 'UNKNOWN', message: 'This agent does not let Majarra pick the model. Choose its default.', retryable: false };
const modelOf = (events: readonly EngineEvent[]): unknown => events.find((e) => e.type === 'usage')?.model;

it.each([
  ['config', 'set pick-model=gemini-3-pro'],
  ['groups', 'set pick-model=gemini-3-pro'],
  ['list', 'model gemini-3-pro'],
] as const)('the picked model reaches a fake ACP agent before session/prompt (%s)', async (offers, sent) => {
  const events = await collect(engineWith(offers), 'plain', { model: 'gemini-3-pro' });
  expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  expect(calls()).toEqual([sent, 'prompt']);
});

it('is sent once: the next turn on the same model asks for nothing, and one with none goes back to the default', async () => {
  const engine = engineWith('config');
  const turn = (more: CollectOptions) => collect(engine, 'plain', { threadId: 't', ...more });
  await turn({ model: 'gemini-3-pro' });
  await turn({ model: 'gemini-3-pro' });
  await turn({});
  expect(calls()).toEqual(['set pick-model=gemini-3-pro', 'prompt', 'prompt', 'set pick-model=gemini-3-flash', 'prompt']);
});

it.each(['', 'config', 'list'] as const)('an agent with no model choice gives the plain error and no prompt is sent (%s)', async (offers) => {
  const engine = engineWith(offers);
  const events = await collect(engine, 'plain', { threadId: 't', model: 'gpt-9' });
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject(PLAIN_ERROR);
  expect(calls()).toEqual([]);
  // The chat goes on once its default is chosen.
  expect((await collect(engine, 'plain', { threadId: 't' })).at(-1)).toMatchObject({ type: 'result', status: 'completed' });
});

it('an agent that refuses the choice gives the plain error too', async () => {
  const events = await collect(engineWith('config', {}, { FAKE_ACP_MODEL_REFUSED: '1' }), 'plain', { model: 'gemini-3-pro' });
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject(PLAIN_ERROR);
  expect(calls()).toEqual(['set pick-model=gemini-3-pro']);
});

it.each(['config', 'list'] as const)('an agent on a model outside its terms row is refused (%s)', async (offers) => {
  const engine = engineWith(offers, { allowedModels: ['gemini-*'] }, { FAKE_ACP_MODEL_NOW: 'claude-opus-5' });
  const events = await collect(engine, 'plain', { threadId: 't' });
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({ type: 'error', code: 'UNKNOWN', retryable: false });
  expect((events[0] as { message: string }).message).toContain('claude-opus-5');
  expect(calls()).toEqual([]);
  // Picking an allowed one is the way out.
  await collect(engine, 'plain', { threadId: 't', model: 'gemini-3-pro' });
  expect(calls().at(-1)).toBe('prompt');
});

it('says which model answered when none was picked, and nothing when the agent does not tell', async () => {
  expect(modelOf(await collect(engineWith('list'), 'plain'))).toBe('gemini-3-flash');
  const silent = await collect(engineWith(''), 'plain');
  expect(silent.some((e) => e.type === 'usage' && e.model !== undefined)).toBe(false);
});

it('keeps the choice of a session opened again after a restart', async () => {
  const sessions = path.join(dir, 'sessions.json');
  const env = { FAKE_ACP_LOAD_SESSION: '1', FAKE_ACP_SESSIONS: sessions };
  const kept = new Map<string, { sessionId: string; fingerprint: string }>();
  const sessionStore = { get: (t: string) => kept.get(t), set: (t: string, s: { sessionId: string; fingerprint: string }) => void kept.set(t, s), delete: (t: string) => void kept.delete(t) };
  await collect(engineWith('config', { sessionStore }, env), 'plain', { threadId: 't', model: 'gemini-3-pro' });
  await closeFakeAcpEngines();
  await collect(engineWith('config', { sessionStore }, env), 'plain', { threadId: 't', model: 'gemini-3-pro' });
  expect(readAgentLog(log).some((l) => l.msg['method'] === 'session/load')).toBe(true);
  // The opened session says what it runs on; the fake starts it on its default again.
  expect(calls()).toEqual(['set pick-model=gemini-3-pro', 'prompt', 'set pick-model=gemini-3-pro', 'prompt']);
});
