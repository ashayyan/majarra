/** The folder of a turn: a chat with a copy of its own works there, not in the engine's folder. */
import { afterEach, expect, it } from 'vitest';
import { MemoryCodexState } from '../../src/engines/codex/codex-state.js';
import type { EngineLauncher } from '../../src/machines/machine-engines.js';
import { collect } from '../contract/engine-contract.js';
import { closeFakeCodex, FAKE_APP_SERVER, fakeCodex, type FakeCodex } from './harness.js';

afterEach(closeFakeCodex);

const folders = (fake: FakeCodex, method: string): unknown[] =>
  fake.received().flatMap((r) => (r.msg.method === method ? [(r.msg.params as Record<string, unknown>)['cwd']] : []));

it('works in the folder of the turn, with a Codex thread for each folder', async () => {
  const state = new MemoryCodexState();
  const first = fakeCodex({ cwd: '/work', state });
  for (const cwd of [undefined, '/work', '/copy', '/copy']) await collect(first.engine, 'plain', { threadId: 't', ...(cwd !== undefined && { request: { cwd } }) });
  expect(folders(first, 'thread/start')).toEqual(['/work', '/copy']);
  await first.engine.closeAll();
  // After a restart the thread of another folder is not taken up again.
  const second = fakeCodex({ cwd: '/work', state });
  await collect(second.engine, 'plain', { threadId: 't', request: { cwd: '/copy' } });
  await collect(second.engine, 'plain', { threadId: 't' });
  expect(folders(second, 'thread/resume')).toEqual(['/copy']);
  expect(folders(second, 'thread/start')).toEqual(['/work']);
});

it('leaves the folder on another machine to that machine', async () => {
  const launcher: EngineLauncher = { machineId: 'm', launch: (_, args) => ({ command: process.execPath, args: [FAKE_APP_SERVER, ...args] }), cwd: () => '/there' };
  const fake = fakeCodex({ launcher });
  await collect(fake.engine, 'plain', { threadId: 't', request: { cwd: '/copy' } });
  await collect(fake.engine, 'plain', { threadId: 't' });
  expect(folders(fake, 'thread/start')).toEqual(['/there']);
});
