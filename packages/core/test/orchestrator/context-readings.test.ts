/** How full a chat is: one reading per chat, of its newest run, also in a room and when a backup takes over. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { EngineRouter } from '../../src/engines/engine-router.js';
import { FakeEngine, type FakeScript } from '../../src/engines/fake-engine.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { BotStore, RoomStore, ThreadContextStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
let rooms: RoomStore;
let readings: ThreadContextStore;
let orchestrator: Orchestrator;

const says = (usedTokens: number, windowTokens: number | null = null, compacted = false): FakeScript => [
  { kind: 'context', reading: { usedTokens, windowTokens, ...(compacted && { compacted: true as const }) } },
  { kind: 'emit', event: { type: 'text_delta', text: 'ok' } },
  { kind: 'emit', event: { type: 'result', status: 'completed' } },
];
const quiet: FakeScript = [{ kind: 'emit', event: { type: 'result', status: 'completed' } }];

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
  rooms = new RoomStore(db);
  readings = new ThreadContextStore(db);
  const engine = new EngineRouter({
    defaultEngine: 'claude',
    engines: {
      claude: new FakeEngine({ scripts: { plain: says(900, 200_000), sums: says(100, 200_000, true), quiet, full: [{ kind: 'emit', event: { type: 'error', code: 'RATE_LIMITED', message: 'x', retryable: true } }] } }),
      codex: new FakeEngine({ scripts: { plain: says(40, 258_400), quiet, full: quiet } }),
    },
  });
  orchestrator = new Orchestrator({
    db,
    threads,
    engine,
    onEvent: () => undefined,
    contextReadings: readings,
    threadConfigFor: (id) => bots.threadConfig(id),
    threadChoiceFor: (id) => threads.choice(id),
    roomFor: (id) => rooms.routing(id),
  });
});
afterEach(() => db.close());

const say = (threadId: string, text: string): Promise<unknown> => orchestrator.send({ threadId, text }).done;

it('keeps the newest reading, and says when the engine summed the chat up', async () => {
  const threadId = threads.create({ title: 't' }).id;
  await say(threadId, 'plain');
  expect(readings.get(threadId)).toMatchObject({ engine: 'claude', usedTokens: 900, windowTokens: 200_000, compactedAt: null });
  await say(threadId, 'sums');
  await say(threadId, 'quiet');
  expect(readings.get(threadId)).toMatchObject({ usedTokens: 100, compactedAt: expect.any(String) as string });
});

it('a backup on another engine clears what the first one said', async () => {
  const bot = bots.create({ name: 'Noor', avatar: 'sky', engine: 'claude', fallbacks: [{ engine: 'codex', model: null }] });
  const threadId = threads.create({ title: 't', botId: bot.id }).id;
  await say(threadId, 'plain');
  await say(threadId, 'full');
  expect(readings.get(threadId)).toMatchObject({ engine: 'codex', usedTokens: null, windowTokens: null });
});

it("a room keeps one reading, its newest run's", async () => {
  const a = bots.create({ name: 'Ada', avatar: 'sky', engine: 'claude' });
  const b = bots.create({ name: 'Bo', avatar: 'sky', engine: 'codex' });
  const threadId = threads.create({ title: 'room', roomId: rooms.create({ name: 'Room', memberIds: [a.id, b.id] }).id }).id;
  await say(threadId, '@Ada @Bo hello');
  expect(db.prepare('SELECT count(*) AS n FROM thread_context').get()).toEqual({ n: 1 });
  expect(readings.get(threadId)).toMatchObject({ engine: 'codex', usedTokens: 40 });
});
