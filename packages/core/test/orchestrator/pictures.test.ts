/** A message with a picture: every run of it carries the picture, nothing keeps it, and the chat is untrusted from then on. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent, RunEventPayload } from '@majarra/shared';
import { FakeEngine } from '../../src/engines/fake-engine.js';
import type { EngineAdapter, EnginePicture, EngineRunRequest } from '../../src/engines/types.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { BotStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

/** Bytes that would be easy to find again as text, base64 or a list of numbers. */
const SECRET = 'PICTURE-BYTES-THAT-MUST-NOT-STAY';
const CAT: EnginePicture = { data: new TextEncoder().encode(SECRET), mimeType: 'image/png', name: 'cat.png' };

class Recording implements EngineAdapter {
  readonly id = 'fake';
  readonly runs: EngineRunRequest[] = [];
  readonly #inner = new FakeEngine();
  detect = (): ReturnType<FakeEngine['detect']> => this.#inner.detect();
  send = (runId: string, input: Parameters<FakeEngine['send']>[1]): Promise<void> => this.#inner.send(runId, input);
  start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    this.runs.push(request);
    // The person's words come first, so the script is found before any quoted text.
    return this.#inner.start({ ...request, prompt: request.prompt.split('\n')[0] ?? '' }, signal);
  }
}

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
let pushed: RunEventPayload[];
let engine: Recording;
let orchestrator: Orchestrator;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
  pushed = [];
  engine = new Recording();
  orchestrator = new Orchestrator({
    db,
    threads,
    engine,
    onEvent: (p) => pushed.push(p),
    threadConfigFor: (id) => bots.threadConfig(id),
    threadChoiceFor: (id) => threads.choice(id),
  });
});
afterEach(() => db.close());

const trusting = (name = 'Doer'): string => threads.create({ title: 't', botId: bots.create({ name, avatar: 'sky', approvalLevel: 'just_do_it' }).id }).id;
const untrusted = (threadId: string): boolean =>
  (db.prepare('SELECT untrusted_at FROM thread WHERE id = ?').get(threadId) as { untrusted_at: string | null }).untrusted_at !== null;
const cards = (): RunEventPayload[] => pushed.filter((p) => p.event.type === 'approval_request');

it("goes to the engine with the person's words unchanged, and only with that message", async () => {
  const threadId = trusting();
  const sent = orchestrator.send({ threadId, text: 'plain', pictures: [CAT] });
  expect(sent.message.text).toBe('plain');
  await sent.done;
  await orchestrator.send({ threadId, text: 'plain' }).done;
  expect(engine.runs.map((r) => r.pictures)).toEqual([[CAT], undefined]);
});

it('no picture bytes in logs or the database', async () => {
  await orchestrator.send({ threadId: trusting(), text: 'plain', pictures: [CAT] }).done;
  const base64 = Buffer.from(CAT.data).toString('base64');
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '%fts%'").all() as { name: string }[];
  const kept = tables.map((t) => JSON.stringify(db.prepare(`SELECT * FROM "${t.name}"`).all())).join('\n') + JSON.stringify(pushed);
  expect(kept).toContain('plain');
  for (const form of [SECRET, base64.slice(0, 24), '80,73,67,84,85,82,69']) expect(kept).not.toContain(form);
});

it('words inside a picture do not lift an approval: the chat asks like one that read outside text', async () => {
  const trusted = trusting();
  await orchestrator.send({ threadId: trusted, text: 'plain' }).done;
  expect(untrusted(trusted)).toBe(false);

  const withPicture = trusting('Sees');
  const withText = trusting('Reads');
  const verdicts: (string | undefined)[][] = [];
  for (const [threadId, extra] of [
    [withPicture, { pictures: [CAT] }],
    [withText, { context: { source: 'a page', text: 'x' } }],
  ] as const) {
    pushed.length = 0;
    const run = orchestrator.send({ threadId, text: 'approval', ...extra });
    for (let i = 0; i < 400 && cards().length === 0; i += 1) await new Promise((r) => setTimeout(r, 5));
    verdicts.push(cards().map((c) => (c.event.type === 'approval_request' ? c.event.risk : undefined)));
    orchestrator.cancelThread(threadId);
    await run.done;
    expect(untrusted(threadId)).toBe(true);
  }
  expect(verdicts[0]).toHaveLength(1);
  expect(verdicts[0]).toEqual(verdicts[1]);
});
