import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BotBudget,
  decideApproval,
  PICTURE_MODELS,
  PictureApi,
  PictureSpend,
  PictureTools,
  RoomCaps,
  UsageLedger,
  withPictureTools,
  type PictureChoice,
} from '../../src/index.js';
import { openDatabase, runMigrations } from '../../src/store/index.js';

const KEY = 'sk-secretsecretsecretsecret1234';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('picture')]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('photo')]);
const now = () => new Date('2026-12-24T09:00:00.000Z');
const at = now().toISOString();
const signal = new AbortController().signal;

let root: string;
let outside: string;
let db: DatabaseSync;
let choice: PictureChoice | null;
let folder: string | null;
let saved: { threadId: string; file: string }[];
let send: ReturnType<typeof vi.fn<(url: string, init: RequestInit) => Promise<Response>>>;
let tools: PictureTools;

const answer = (bytes: Buffer = PNG, more: object = {}): Response =>
  Response.json({ data: [{ b64_json: bytes.toString('base64') }], usage: { input_tokens: 1_000, input_tokens_details: { text_tokens: 200, image_tokens: 800 }, output_tokens: 1_000, total_tokens: 2_000 }, ...more });
const make = (args: Record<string, unknown> = {}) => tools.call('pictures__generate', { prompt: 'A red kite over the sea', ...args }, signal, { threadId: 't1' });
const edit = (args: Record<string, unknown>) => tools.call('pictures__edit', { prompt: 'Make it blue', ...args }, signal, { threadId: 't1' });
const body = (n = 0): Record<string, unknown> => JSON.parse(send.mock.calls[n]?.[1].body as string) as Record<string, unknown>;
const usage = () => db.prepare('SELECT bot_id, run_id, engine, model, source, input_tokens, output_tokens, cost_usd, cost_estimated FROM usage_event').all();

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'majarra-pic-'));
  outside = await mkdtemp(path.join(tmpdir(), 'majarra-out-'));
  db = openDatabase(':memory:');
  runMigrations(db);
  db.prepare("INSERT INTO bot (id, name, avatar, model, engine, budget_daily, created_at, updated_at) VALUES ('b1', 'B', 'x', 'm', 'ollama', 1, ?, ?)").run(at, at);
  db.prepare("INSERT INTO thread (id, title, bot_id, created_at, updated_at) VALUES ('t1', 'T', 'b1', ?, ?)").run(at, at);
  choice = { provider: 'openai', model: 'gpt-image-2.6-flare', key: KEY };
  folder = root;
  saved = [];
  send = vi.fn(() => Promise.resolve(answer()));
  tools = new PictureTools({
    api: new PictureApi({ fetch: send, timeoutMs: 200 }),
    choice: () => Promise.resolve(choice),
    folderFor: () => folder,
    workDir: root,
    spend: new PictureSpend({ db, now, budget: new BotBudget({ db, now }), caps: new RoomCaps({ db, now }), ledger: new UsageLedger({ db, now }) }),
    onSaved: (picture) => saved.push(picture),
  });
});
afterEach(async () => {
  db.close();
  await rm(root, { recursive: true, force: true });
  await rm(outside, { recursive: true, force: true });
});

describe('making a picture', () => {
  it('sends the words to the chosen model with the key in its header, and shows the picture', async () => {
    const out = await make({ shape: 'wide', name: 'kite' });
    expect(out).toMatchObject({ isError: false, image: { data: PNG.toString('base64'), mimeType: 'image/png' } });
    expect(out.text).toContain('kite.png');
    expect(send.mock.calls[0]?.[0]).toBe('https://api.openai.com/v1/images/generations');
    expect(new Headers(send.mock.calls[0]?.[1].headers).get('authorization')).toBe(`Bearer ${KEY}`);
    expect(send.mock.calls[0]?.[1].redirect).toBe('error');
    expect(body()).toEqual({ model: 'gpt-image-2.6-flare', prompt: 'A red kite over the sea', n: 1, size: '1536x1024' });
    expect(saved).toEqual([{ threadId: 't1', file: path.join(root, 'kite.png') }]);
  });

  it('saved inside the folder and never over a file', async () => {
    await writeFile(path.join(root, 'kite.png'), 'mine');
    expect((await make({ name: 'kite' })).text).toContain('kite 2.png');
    expect((await make({ name: 'kite.png' })).text).toContain('kite 3.png');
    const both = await Promise.all([make({ name: 'kite' }), make({ name: 'kite' })]);
    expect(both.every((r) => !r.isError)).toBe(true);
    expect((await readdir(root)).sort()).toEqual(['kite 2.png', 'kite 3.png', 'kite 4.png', 'kite 5.png', 'kite.png']);
    expect(await readFile(path.join(root, 'kite.png'), 'utf8')).toBe('mine');
  });

  it('with no name it is named after the words asked for, and ends the way its bytes are', async () => {
    send.mockImplementation(() => Promise.resolve(answer(JPEG)));
    const out = await make({ prompt: '../../A "red" kite: over/the sea, in the early evening light' });
    expect(await readdir(root)).toEqual(['A red kite over the sea.jpg']);
    // The bridge passes on PNG pictures only.
    expect(out.image).toBeUndefined();
    await make({ prompt: '...' });
    expect(await readdir(root)).toContain('picture.jpg');
  });

  it.each(['../up', '..', 'a/b', 'a\\b', 'C:x', 'a.png:hidden', '.hidden', 'nul', 'COM1.png', 'end.', 'a\u0000b', 'a\nb', ' '])('a name with .. or a stream is refused: %j', async (name) => {
    expect((await make({ name })).isError).toBe(true);
    expect(send).not.toHaveBeenCalled();
    expect(await readdir(root)).toEqual([]);
  });

  it('an answer that is not a picture is refused, and still counted', async () => {
    send.mockResolvedValue(answer(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')));
    const out = await make();
    expect(out.isError).toBe(true);
    expect(out.text).toContain('not a picture');
    expect(await readdir(root)).toEqual([]);
    expect(usage()).toHaveLength(1);
  });

  it('refuses words that are empty or too long and keys it does not know', async () => {
    for (const args of [{ prompt: '' }, { prompt: '  ' }, { prompt: 'x'.repeat(4_001) }, { shape: 'round' }, { n: 4 }, { name: 'x'.repeat(81) }]) expect((await make(args)).isError).toBe(true);
    expect((await tools.call('pictures__generate', { prompt: 'x' }, signal)).isError).toBe(true);
    expect((await tools.call('pictures__generate', { prompt: 'x' }, AbortSignal.abort(), { threadId: 't1' })).isError).toBe(true);
    expect(send).not.toHaveBeenCalled();
  });
});

describe('changing a picture', () => {
  it("never reads or writes in another chat's copy, but works in the chat's own", async () => {
    const [mine, theirs] = ['mine', 'theirs'].map((chat) => path.join(root, 'worktrees', chat)) as [string, string];
    for (const copy of [mine, theirs]) {
      await mkdir(copy, { recursive: true });
      await writeFile(path.join(copy, 'cat.jpg'), JPEG);
    }
    for (const at of ['worktrees/theirs/cat.jpg', path.join(theirs, 'cat.jpg')]) expect((await edit({ file_path: at })).isError, at).toBe(true);
    folder = mine;
    expect((await edit({ file_path: '../theirs/cat.jpg' })).isError).toBe(true);
    expect(send).not.toHaveBeenCalled();
    expect((await edit({ file_path: 'cat.jpg' })).isError).toBe(false);
    expect(await readdir(theirs)).toEqual(['cat.jpg']);
  });

  it('sends the file and saves the answer beside it under a new name', async () => {
    await mkdir(path.join(root, 'art'));
    await writeFile(path.join(root, 'art', 'cat.jpg'), JPEG);
    const out = await edit({ file_path: 'art/cat.jpg' });
    expect(out.isError).toBe(false);
    expect(send.mock.calls[0]?.[0]).toBe('https://api.openai.com/v1/images/edits');
    expect(body()).toEqual({ model: 'gpt-image-2.6-flare', prompt: 'Make it blue', n: 1, images: [{ image_url: `data:image/jpeg;base64,${JPEG.toString('base64')}` }] });
    expect((await readdir(path.join(root, 'art'))).sort()).toEqual(['cat.jpg', 'cat.png']);
    expect(await readFile(path.join(root, 'art', 'cat.jpg'))).toEqual(JPEG);
  });

  it('edit of a file outside the folder is refused', async () => {
    await writeFile(path.join(outside, 'secret.png'), PNG);
    await symlink(path.join(outside, 'secret.png'), path.join(root, 'link.png'));
    for (const file_path of [path.join(outside, 'secret.png'), `../${path.basename(outside)}/secret.png`, 'link.png']) {
      const out = await edit({ file_path });
      expect(out.isError).toBe(true);
      expect(out.text).toContain('outside');
    }
    expect(send).not.toHaveBeenCalled();
  });

  it.skipIf(process.platform === 'win32')('a file that is missing, a folder, a pipe, not a picture or too big is refused without being sent', async () => {
    await writeFile(path.join(root, 'notes.png'), 'just words');
    await writeFile(path.join(root, 'big.png'), Buffer.concat([PNG, Buffer.alloc(21 * 1024 * 1024)]));
    await mkdir(path.join(root, 'folder.png'));
    execFileSync('mkfifo', [path.join(root, 'pipe.png')]);
    for (const file_path of ['none.png', 'notes.png', 'big.png', 'folder.png', 'pipe.png']) expect((await edit({ file_path })).isError).toBe(true);
    expect(send).not.toHaveBeenCalled();
  });

  it('xAI gets the same request in its own words', async () => {
    choice = { provider: 'xai', model: 'grok-imagine-image-2.0', key: 'xai-secretsecretsecretsecret' };
    send.mockImplementation(() => Promise.resolve(Response.json({ data: [{ b64_json: JPEG.toString('base64'), respect_moderation: true }], usage: { cost_in_usd_ticks: 400_000_000 } })));
    await writeFile(path.join(root, 'cat.png'), PNG);
    await make({ shape: 'tall' });
    await edit({ file_path: 'cat.png' });
    expect(send.mock.calls.map((c) => c[0])).toEqual(['https://api.x.ai/v1/images/generations', 'https://api.x.ai/v1/images/edits']);
    expect(body(0)).toEqual({ model: 'grok-imagine-image-2.0', prompt: 'A red kite over the sea', n: 1, response_format: 'b64_json', resolution: '1k', aspect_ratio: '2:3' });
    expect(body(1)).toMatchObject({ image: { type: 'image_url', url: `data:image/png;base64,${PNG.toString('base64')}` } });
    expect(usage()[0]).toMatchObject({ engine: 'xai', cost_usd: 0.04, cost_estimated: 1 });
  });
});

describe('what it costs', () => {
  it('each picture counts for the bot, at list price', async () => {
    await make();
    // 200 text tokens at 5, 800 picture tokens at 8 and 1,000 made at 30 dollars a million.
    expect(usage()).toEqual([{ bot_id: 'b1', run_id: null, engine: 'openai', model: 'gpt-image-2.6-flare', source: 'api', input_tokens: 1_000, output_tokens: 1_000, cost_usd: 0.0374, cost_estimated: 1 }]);
    expect(new BotBudget({ db, now }).check('b1')?.spentUsd).toBe(0.0374);
  });

  it('a cost the vendor does not let us work out stays unknown', async () => {
    send.mockResolvedValue(Response.json({ data: [{ b64_json: PNG.toString('base64') }] }));
    expect((await make()).text).toContain('cost is not known');
    choice = { provider: 'openai', model: 'some-later-model', key: KEY };
    send.mockResolvedValue(answer());
    await make();
    expect(usage()).toMatchObject([{ cost_usd: null, cost_estimated: 0 }, { cost_usd: null, cost_estimated: 0 }]);
  });

  it('over the daily cap nothing is sent', async () => {
    db.prepare("UPDATE bot SET budget_daily = 0.05 WHERE id = 'b1'").run();
    expect((await make()).isError).toBe(false);
    expect((await make()).isError).toBe(false);
    const out = await make();
    expect(out.isError).toBe(true);
    expect(out.text).toContain('daily cap');
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('in a room it is the bot that is answering whose cap counts, and the cap of the room', async () => {
    db.prepare("INSERT INTO bot (id, name, avatar, model, engine, budget_daily, created_at, updated_at) VALUES ('b2', 'C', 'x', 'm', 'ollama', 0, ?, ?)").run(at, at);
    db.prepare("INSERT INTO run (id, thread_id, bot_id, engine, status, started_at) VALUES ('r1', 't1', 'b2', 'ollama', 'running', ?)").run(at);
    expect((await make()).text).toContain('daily cap');
    db.prepare("UPDATE bot SET budget_daily = NULL WHERE id = 'b2'").run();
    expect((await make()).isError).toBe(false);
    expect(usage()).toMatchObject([{ bot_id: 'b2' }]);
    db.prepare("INSERT INTO room (id, name, cap_daily, created_at) VALUES ('room', 'R', 0, ?)").run(at);
    db.prepare("UPDATE thread SET room_id = 'room' WHERE id = 't1'").run();
    expect((await make()).text).toContain('daily cap');
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('when the vendor says no', () => {
  it("the vendor's refusal reaches the model in plain words", async () => {
    send.mockResolvedValue(Response.json({ error: { code: 'moderation_blocked', message: `Your request was rejected\nby the safety system. ${KEY}` } }, { status: 400 }));
    const out = await make();
    expect(out.isError).toBe(true);
    expect(out.text).toContain('OpenAI refused it: "Your request was rejected by the safety system.');
    expect(out.text).not.toContain(KEY);
    choice = { provider: 'xai', model: 'grok-imagine-image', key: KEY };
    send.mockResolvedValue(Response.json({ code: 'invalid', error: 'Bad words' }, { status: 400 }));
    expect((await make()).text).toContain('xAI refused it: "Bad words"');
    send.mockResolvedValue(Response.json({ data: [{ respect_moderation: false }] }));
    expect((await make()).text).toContain('against its rules');
  });

  it.each([
    [401, 'refused the key'],
    [403, 'refused the key'],
    [404, 'does not have the model'],
    [429, 'limit'],
    [500, 'did not answer'],
  ])('%i gives a plain sentence without the key', async (status, words) => {
    send.mockResolvedValue(Response.json({ error: { message: `Incorrect API key ${KEY}` } }, { status }));
    const out = await make();
    expect(out).toMatchObject({ isError: true });
    expect(out.text).toContain(words);
    expect(out.text).not.toContain(KEY);
    expect(usage()).toEqual([]);
  });

  it('a slow answer, no network, an endless answer and a cancel end the call', async () => {
    const wait = (_url: string, init: RequestInit) => new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    send.mockImplementation(wait);
    expect((await make()).text).toContain('took too long');
    const stop = new AbortController();
    const running = tools.call('pictures__generate', { prompt: 'x' }, stop.signal, { threadId: 't1' });
    setTimeout(() => stop.abort(), 20);
    expect((await running).text).toContain('cancelled');
    send.mockRejectedValue(new Error(KEY));
    const down = await make();
    expect(down.text).toContain('could not be reached');
    expect(down.text).not.toContain(KEY);
    send.mockResolvedValue(new Response(new ReadableStream({ pull: (c) => c.enqueue(new Uint8Array(4_000_000)) })));
    expect((await new PictureApi({ fetch: send }).make({ ...(choice as PictureChoice), prompt: 'x' }, signal))).toEqual({ problem: 'bad_answer' });
  });
});

describe('beside the other tools', () => {
  const rest = { list: () => Promise.resolve([{ name: 'app__x', description: 'x', inputSchema: {} }]), call: vi.fn(() => Promise.resolve({ text: 'rest', isError: false })) };
  const names = async (threadId?: string) => (await withPictureTools(rest, tools).list(threadId === undefined ? undefined : { threadId })).map((t) => t.name);

  it('is offered in a chat on this PC once a provider is chosen, and nowhere else', async () => {
    expect(await names('t1')).toEqual(['pictures__generate', 'pictures__edit', 'app__x']);
    expect(await names()).toEqual(['app__x']);
    folder = null;
    expect(await names('t1')).toEqual(['app__x']);
    expect((await make()).isError).toBe(true);
    folder = root;
    choice = null;
    expect(await names('t1')).toEqual(['app__x']);
    expect((await make()).text).toContain('Settings');
    expect((await withPictureTools(rest, tools).call('app__x', {}, signal)).text).toBe('rest');
  });

  it('asks as a write at just do it', () => {
    for (const name of ['pictures__generate', 'pictures__edit']) {
      const full = `mcp__majarra__${name}`;
      const h = tools.hints(full);
      expect(h).toMatchObject({ hints: { readOnly: false }, trusted: true });
      const call = { tool: full, engineRisk: 'medium' as const, input: { prompt: 'a cat', file_path: 'cat.png' }, hints: h?.hints ?? {}, trustHints: true };
      expect(decideApproval({ level: 'just_do_it', tainted: false, workspaceDirs: [root] }, call).action).toBe('ask');
    }
    expect(tools.hints('mcp__other__pictures__generate')).toBeUndefined();
  });

  it('every model in the list has a page and a day it was checked', () => {
    for (const p of Object.values(PICTURE_MODELS)) {
      expect(p.page).toMatch(/^https:/);
      expect(p.checkedOn).toMatch(/^\d{4}-\d\d-\d\d$/);
      expect(p.models.length).toBeGreaterThan(0);
    }
  });
});
