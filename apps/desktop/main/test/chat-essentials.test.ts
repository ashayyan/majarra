/** Chat essentials over IPC: what the window asks, on the real stores and the fake engine. */
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatEssentialsRequestSchemas, type ThreadChangedPayload } from '@majarra/shared';
import {
  AttachmentStore,
  BotStore,
  ContextBudgeter,
  FakeEngine,
  Orchestrator,
  PlanStore,
  QueuedMessages,
  SavedPrompts,
  SessionSearch,
  ThreadContextStore,
  ThreadStore,
  createRedactor,
  openDatabase,
  runMigrations,
} from '@majarra/core';
import { ATTACH_CHAT_MAX, createChatEssentials, type ChatEssentialsDeps } from '../src/chat-essentials.js';
import { chatHandlers } from '../src/chat-handlers.js';
import { BusyError, NotFoundError, NotImplementedError } from '../src/ipc-router.js';

const GONE = '0f8fad5b-d9cb-469f-a165-70867728950e';
const SECRET = 'vault-value-123456';
const notYet = (channel: string) => () => Promise.reject(new NotImplementedError(channel));

let db: DatabaseSync;
let threads: ThreadStore;
let orchestrator: Orchestrator;
let attachments: AttachmentStore;
let save: ReturnType<typeof vi.fn<ChatEssentialsDeps['save']>>;
let changes: ThreadChangedPayload[];
let deps: ChatEssentialsDeps;
let ipc: ReturnType<typeof chatHandlers>;
let id: string;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  attachments = new AttachmentStore();
  changes = [];
  save = vi.fn<ChatEssentialsDeps['save']>(async () => true);
  const bots = new BotStore(db);
  const redactor = createRedactor(() => [SECRET]);
  orchestrator = new Orchestrator({ db, threads, engine: Object.assign(new FakeEngine(), { engineIdFor: () => 'claude' }), onEvent: () => undefined, queue: new QueuedMessages(db), onThreadChanged: (c) => changes.push(c) });
  deps = {
    threads,
    orchestrator,
    deletes: {
      info: async () => ({ running: false, helpers: 0, copy: null, facts: 0, routine: null }),
      delete: (at) => ({ threadIds: [at], undoMs: 1 }),
      restore: () => threads.list()[0] as never,
    },
    search: new SessionSearch(db, { redactor }),
    context: new ThreadContextStore(db),
    summaryOf: (at) => new ContextBudgeter({ db }).summaryOf(at),
    compacting: () => false,
    sides: { ask: () => ({ refused: 'ROOM' }), stop: () => undefined, close: () => undefined },
    attachments,
    files: { find: async () => ({ files: [] }), attach: async () => ({ files: [], refused: [] }) },
    prompts: new SavedPrompts(db),
    save,
    nameOf: (botId) => bots.get(botId)?.name ?? null,
    redactor,
    onChanged: (c) => changes.push(c),
  };
  ipc = chatHandlers(notYet, { chat: createChatEssentials(deps) });
  id = threads.create({ title: 'Lighthouse', botId: bots.create({ name: 'Noor', avatar: 'sky' }).id }).id;
});
afterEach(() => db.close());

const say = (text: string, role: 'user' | 'assistant' = 'user', at = id): void => {
  const message = threads.send({ threadId: at, text });
  if (role === 'assistant') db.prepare("UPDATE message SET role = 'assistant' WHERE id = ?").run(message.id);
};

it('answers every channel, and none of them without the service', async () => {
  const channels = Object.keys(chatEssentialsRequestSchemas).sort();
  expect(Object.keys(createChatEssentials(deps)).sort()).toEqual(channels);
  const without = chatHandlers(notYet);
  expect(Object.keys(without).sort()).toEqual(channels);
  await expect(without['prompt.list']({})).rejects.toThrow(NotImplementedError);
});

describe('the chat list', () => {
  it('renames, pins and archives, and tells the window each time', async () => {
    expect((await ipc['thread.rename']({ threadId: id, title: 'Tower' })).title).toBe('Tower');
    expect(await ipc['thread.pin']({ threadId: id, on: true })).toHaveProperty('pinnedAt');
    expect(await ipc['thread.archive']({ threadId: id, on: true })).toHaveProperty('archivedAt');
    expect(changes).toEqual(Array.from({ length: 3 }, () => ({ threadId: id, what: 'list' })));
    await expect(ipc['thread.rename']({ threadId: GONE, title: 'x' })).rejects.toThrow(NotFoundError);
    expect(changes).toHaveLength(3);
  });

  it('names a chat after the words it starts with, and leaves a key in them out', async () => {
    const key = ['gh', 'p_'].join('') + 'a1B2'.repeat(9);
    expect((await ipc['thread.rename']({ threadId: id, words: `Push  it\nwith ${key} and say how it went` })).title).toBe('Push it with [key] and say how it went');
    // The cut of a long name does not leave half a key either.
    const { title } = await ipc['thread.rename']({ threadId: id, words: `${'word '.repeat(10)}${key}` });
    expect(title).toBe(`${'word '.repeat(10)}[key]`);
    expect((await ipc['thread.rename']({ threadId: id, words: 'x'.repeat(200) })).title).toHaveLength(60);
  });

  it('searches the chats, archived ones only when asked', async () => {
    say('The lamp is out');
    threads.archive(id, true);
    expect((await ipc['thread.search']({ query: 'lamp' })).hits).toEqual([]);
    expect((await ipc['thread.search']({ query: 'lamp', archived: true })).hits).toMatchObject([{ threadId: id, archived: true }]);
  });
});

describe('thread.export', () => {
  it.each(['md', 'pdf'] as const)('hands the whole chat over to be saved as %s, secrets masked', async (format) => {
    threads.rename(id, `Key ${SECRET}`);
    say(`Use ${SECRET}`);
    say('<script>done</script>', 'assistant');
    expect(await ipc['thread.export']({ threadId: id, format, steps: true })).toEqual({ saved: true });
    const [copy] = save.mock.calls[0] ?? [];
    expect(copy?.format).toBe(format);
    expect(copy?.text).toContain(format === 'pdf' ? '&lt;script&gt;done' : '<script>done');
    expect(JSON.stringify(copy)).not.toContain(SECRET);
  });

  it('says when the person closed the dialog, and refuses a chat that is not there', async () => {
    save.mockResolvedValue(false);
    expect(await ipc['thread.export']({ threadId: id, format: 'md', steps: false })).toEqual({ saved: false });
    await expect(ipc['thread.export']({ threadId: GONE, format: 'md', steps: false })).rejects.toThrow(NotFoundError);
    expect(save).toHaveBeenCalledTimes(1);
  });
});

describe('thread.context', () => {
  it('says how full the chat is and how much of it is summed up; nothing known is null', async () => {
    expect(await ipc['thread.context']({ threadId: id })).toEqual({ engine: null, usedTokens: null, windowTokens: null, compactedAt: null, summed: 0, compacting: false });
    new ThreadContextStore(db).put(id, { engine: 'claude', model: 'opus' }, { usedTokens: 1_200, windowTokens: 200_000 });
    expect(await ipc['thread.context']({ threadId: id })).toMatchObject({ engine: 'claude', usedTokens: 1_200, windowTokens: 200_000 });
    expect(await ipc['thread.compact']({ threadId: id })).toEqual({ status: 'unavailable' });
    await expect(ipc['thread.context']({ threadId: GONE })).rejects.toThrow(NotFoundError);
  });
});

describe('plans', () => {
  it('answers the mode and the plan, and maps a plan that is no longer the draft', async () => {
    expect(await ipc['plan.setMode']({ threadId: id, on: true })).toEqual({ on: true });
    expect(await ipc['plan.get']({ threadId: id })).toEqual({ on: true, plan: null });
    const stale = { threadId: id, planId: GONE, text: 'Do it' };
    for (const channel of ['plan.save', 'plan.approve', 'plan.dismiss'] as const) {
      await expect(ipc[channel](stale)).rejects.toThrow(expect.objectContaining({ name: 'ChatRuleError', code: 'PLAN_CONFLICT' }) as Error);
    }
    await expect(ipc['plan.get']({ threadId: GONE })).rejects.toThrow(NotFoundError);
  });
});

describe('an approved plan', () => {
  it('goes out as the person left it, with plan mode off', async () => {
    await ipc['plan.setMode']({ threadId: id, on: true });
    const plan = new PlanStore(db).draft(id, null, 'Paint the tower');
    const { message } = await ipc['plan.approve']({ threadId: id, planId: plan.id, text: 'Paint the tower white' });
    expect(message).toMatchObject({ threadId: id, role: 'user', text: 'Do this plan:\n\nPaint the tower white' });
    expect(await ipc['plan.get']({ threadId: id })).toMatchObject({ on: false, plan: { status: 'approved' } });
    await orchestrator.idle(id);
  });
});

describe('a waiting message', () => {
  it('is changed in its place, and refused once it is no longer waiting', async () => {
    const run = orchestrator.send({ threadId: id, text: 'one' });
    const [waiting] = orchestrator.queueMessage(id, 'two').queued;
    const edit = { threadId: id, id: waiting?.id ?? '', text: 'two, better' };
    expect((await ipc['thread.queue.edit'](edit)).queued.map((q) => q.text)).toEqual(['two, better']);
    orchestrator.removeQueued(id, edit.id);
    await expect(ipc['thread.queue.edit'](edit)).rejects.toThrow(NotFoundError);
    orchestrator.cancelThread(id);
    await run.done;
  });
});

describe('attachments', () => {
  it('keeps a long paste as a file', async () => {
    const { files, refused } = await ipc['attach.text']({ name: 'pasted.txt', text: 'line' });
    expect([files[0]?.name, refused]).toEqual(['pasted.txt', []]);
  });

  it('attaches the newest words of another chat, secrets masked, and the chat it goes into is not trusted any more', async () => {
    say('x'.repeat(ATTACH_CHAT_MAX));
    say(`The key is ${SECRET}`);
    say('Noted', 'assistant');
    const { files } = await ipc['attach.chat']({ threadId: id });
    expect(files).toMatchObject([{ name: 'Lighthouse' }]);
    const context = attachments.read(files.map((f) => f.id));
    expect(context.text).toMatch(/Person: The key is ‹secret:[^\n]*\n\nMajarra: Noted$/);
    expect(context.text).not.toContain('xx');
    const target = threads.create({ title: 'Target' }).id;
    const run = orchestrator.send({ threadId: target, text: 'What did we say?', context });
    expect(db.prepare('SELECT untrusted_at IS NOT NULL AS marked FROM thread WHERE id = ?').get(target)).toEqual({ marked: 1 });
    await run.done;
    await expect(ipc['attach.chat']({ threadId: GONE })).rejects.toThrow(NotFoundError);
  });

  it("names a goal's turns as Majarra's, not as the person's words", async () => {
    say('Goal: Put it online\n\nWork this goal to the end. First, break it into steps.');
    say('Goal: Put it online\nStep 1 of 2: Build the pages\nIt counts as done when a.html is there; I check that myself.');
    const { files } = await ipc['attach.chat']({ threadId: id });
    expect(attachments.read(files.map((f) => f.id)).text).toMatch(/Person: Put it online\n\nMajarra: Step 1 of 2: Build the pages$/);
  });

  it('keeps the end of one message that is too long by itself, and refuses an empty chat', async () => {
    const none = await ipc['attach.chat']({ threadId: id });
    expect(none).toEqual({ files: [], refused: [{ name: 'Lighthouse', reason: 'empty' }] });
    say(`${'a'.repeat(ATTACH_CHAT_MAX)}the end`);
    const { files } = await ipc['attach.chat']({ threadId: id });
    const { text } = attachments.read(files.map((f) => f.id));
    expect(text.endsWith('the end')).toBe(true);
    expect(text.length).toBeLessThanOrEqual(ATTACH_CHAT_MAX + 100);
  });
});

it('keeps, lists and removes saved prompts', async () => {
  const { prompts } = await ipc['prompt.save']({ name: 'Weekly', text: 'Write the week' });
  expect(await ipc['prompt.list']({})).toEqual({ prompts });
  await expect(ipc['prompt.save']({ id: GONE, name: 'a', text: 'b' })).rejects.toThrow(NotFoundError);
  expect(await ipc['prompt.remove']({ id: prompts[0]?.id ?? '' })).toEqual({ prompts: [] });
});

it("a refusal the chat's own rules do not know goes through the caller's mapping", async () => {
  const mapped = chatHandlers(notYet, { chat: createChatEssentials({ ...deps, sides: { ...deps.sides, ask: () => { throw new Error('budget'); } } }), sendError: () => new BusyError() });
  await expect(mapped['side.ask']({ threadId: id, sideId: null, text: 'Why?' })).rejects.toThrow(BusyError);
});
