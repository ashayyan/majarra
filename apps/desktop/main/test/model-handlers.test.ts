/** Web research, making pictures, reading aloud and pictures for the model, as the window asks for them. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase, PICTURE_BYTES_MAX, runMigrations, SearchApi, SourceStore, ThreadStore } from '@majarra/core';
import { modelToolsResponseSchemas } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiProviderVault } from '../src/api-providers.js';
import { createDefaultHandlers, type HandlerContext } from '../src/handlers.js';
import { createIpcDispatcher } from '../src/ipc-router.js';
import { createThumbnail, type OpenedImage } from '../src/picture-sizes.js';
import { openPictureSettings } from '../src/pictures.js';
import { openReadAloud } from '../src/read-aloud.js';
import { createResearch, PersonWords, type ResearchDeps } from '../src/research.js';

const KEY = 'BSA_abcdefghijklmnopqrstuvwxyz';
let dataDir: string;
let db: DatabaseSync;
let kept: Map<string, string>;
let clipboard: string;
let logged: unknown[];
beforeEach(() => {
  dataDir = mkdtempSync(path.join(tmpdir(), 'majarra-model-'));
  db = openDatabase(':memory:');
  runMigrations(db);
  kept = new Map();
  clipboard = '';
  logged = [];
});
afterEach(() => {
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const vault: ApiProviderVault = {
  get: (label) => kept.get(label) ?? null,
  has: (label) => kept.has(label),
  delete: (label) => kept.delete(label),
  put: (label, value) => {
    kept.set(label, value);
    return Promise.resolve();
  },
};
const research = (fetch: () => Promise<Response>, over: Partial<ResearchDeps> = {}) =>
  createResearch({
    db,
    vault: () => vault,
    readClipboard: () => clipboard,
    clearClipboard: () => (clipboard = ''),
    words: new PersonWords(),
    log: (entry) => logged.push(entry),
    audit: (kind, summary) => logged.push({ kind, summary }),
    api: new SearchApi({ fetch }),
    ...over,
  });
const answers = (status: number) => () => Promise.resolve(new Response(JSON.stringify({ web: { results: [] } }), { status }));
const pictures = () => openPictureSettings({ dataDir, keyOf: (provider) => kept.get(provider) ?? null });

/** The window's side of the channels, with every answer held to its shape. */
function window(parts: Partial<NonNullable<HandlerContext['modelTools']>>) {
  const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0', modelTools: parts as NonNullable<HandlerContext['modelTools']> }));
  return async (channel: keyof typeof modelToolsResponseSchemas, payload: unknown = {}): Promise<unknown> => {
    const answer = await dispatch(channel, payload);
    if (!answer.ok) return answer.error.code;
    return modelToolsResponseSchemas[channel].parse(answer.data);
  };
}

describe('the search key', () => {
  it('goes from the clipboard to the vault, and the window hears only that it is there', async () => {
    const ask = window({ research: research(answers(200)) });
    expect(await ask('research.status')).toEqual({ key: false });
    clipboard = ` ${KEY}\n`;
    expect(await ask('research.pasteKey')).toEqual({ ok: true });
    expect([...kept.values()]).toEqual([KEY]);
    expect(clipboard).toBe('');
    expect(await ask('research.status')).toEqual({ key: true });
    expect(await ask('research.removeKey')).toEqual({ key: false });
    expect(await ask('research.status')).toEqual({ key: false });
    expect(JSON.stringify(logged)).not.toContain(KEY);
    expect(logged).toContainEqual({ kind: 'secret_put', summary: 'Brave Search key' });
    expect(logged).toContainEqual({ kind: 'secret_delete', summary: 'Brave Search key' });
  });

  it.each([
    ['empty', '', 200],
    ['shape', 'my shopping list', 200],
    ['refused', KEY, 401],
    ['offline', KEY, 0],
  ] as const)('says %s, and saves nothing', async (problem, text, status) => {
    clipboard = text;
    const fetch = vi.fn(status === 0 ? () => Promise.reject(new TypeError('fetch failed')) : answers(status));
    expect(await window({ research: research(fetch) })('research.pasteKey')).toEqual({ ok: false, problem });
    expect(kept.size).toBe(0);
    if (text !== KEY) expect(fetch).not.toHaveBeenCalled();
  });

  it('is not taken while the vault is closed', async () => {
    clipboard = KEY;
    expect(await window({ research: research(answers(200), { vault: () => null }) })('research.pasteKey')).toBe('SECRET_STORE_UNAVAILABLE');
  });
});

describe('what a chat has read', () => {
  it('is listed by number', async () => {
    const threadId = new ThreadStore(db).create({ title: 't' }).id;
    new SourceStore(db, () => new Date('2026-12-24T00:00:00Z')).add(threadId, { url: 'https://www.example.com/a', title: 'A' });
    expect(await window({ research: research(answers(200)) })('research.sources', { threadId })).toEqual({
      sources: [{ n: 1, url: 'https://www.example.com/a', title: 'A', site: 'example.com', readAt: '2026-12-24T00:00:00.000Z' }],
    });
  });

  it("the person's words are kept for each chat, the newest ones", () => {
    const words = new PersonWords();
    for (let n = 0; n < 60; n++) words.note('a', String(n));
    expect(words.of('a')).toHaveLength(50);
    expect(words.of('a').at(-1)).toBe('59');
    for (let n = 0; n < 200; n++) words.note(`chat ${n}`, 'x');
    expect(words.of('a')).toEqual([]);
    expect(words.of('chat 199')).toEqual(['x']);
  });
});

describe('making pictures', () => {
  it('is off until a provider and model are picked, and stays picked after a restart', async () => {
    const ask = window({ pictures: pictures() });
    const [openai] = ((await ask('pictures.status')) as { providers: { id: string; connected: boolean; models: string[] }[] }).providers;
    expect(openai).toMatchObject({ id: 'openai', connected: false });
    const model = openai?.models[0] ?? '';
    expect(await ask('pictures.set', { provider: 'openai', model })).toMatchObject({ chosen: { provider: 'openai', model } });
    expect(pictures().choice()).toBeNull();
    kept.set('openai', 'sk-1');
    expect(pictures().choice()).toEqual({ provider: 'openai', model, key: 'sk-1' });
    expect(await ask('pictures.status')).toMatchObject({ providers: [{ connected: true }, { connected: false }] });
    expect(await ask('pictures.set', { off: true })).toMatchObject({ chosen: null });
    expect(pictures().choice()).toBeNull();
  });

  it('refuses a model that is not on the list, from the window and from the file', async () => {
    expect(await window({ pictures: pictures() })('pictures.set', { provider: 'openai', model: 'dall-e-1' })).toBe('NOT_FOUND');
    writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ pictures: { provider: 'openai', model: 'dall-e-1' } }));
    expect(pictures().status().chosen).toBeNull();
  });
});

describe('reading aloud', () => {
  it('keeps the voice and the speed', async () => {
    const ask = window({ readAloud: openReadAloud(dataDir) });
    expect(await ask('settings.getReadAloud')).toEqual({ voice: null, rate: 1 });
    expect(await ask('settings.setReadAloud', { voice: 'Aria', rate: 1.5 })).toEqual({ voice: 'Aria', rate: 1.5 });
    expect(await ask('settings.setReadAloud', { voice: 'Aria', rate: 9 })).toBe('INVALID_PAYLOAD');
    expect(openReadAloud(dataDir).get()).toEqual({ voice: 'Aria', rate: 1.5 });
    expect(JSON.parse(readFileSync(path.join(dataDir, 'settings.json'), 'utf8'))).toEqual({ readAloud: { voice: 'Aria', rate: 1.5 } });
  });
});

describe('an attached picture', () => {
  const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47]);
  const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe1]);
  function image(width: number, height: number, pngBytes = 10): OpenedImage {
    return {
      isEmpty: () => width === 0,
      getSize: () => ({ width, height }),
      resize: ({ width: w, height: h }) => (w !== undefined ? image(w, Math.round((height * w) / width), pngBytes) : image(Math.round((width * (h ?? 1)) / height), h ?? 1, pngBytes)),
      toDataURL: () => `data:image/png;base64,${width}x${height}`,
      toPNG: () => new Uint8Array(pngBytes),
      toJPEG: () => new TextEncoder().encode(`jpeg ${width}x${height}`),
    };
  }
  const sent = (at: OpenedImage, bytes = JPEG) => new TextDecoder().decode(createThumbnail(() => at)(bytes)?.sent);

  it('reaches the model at most 1,568 pixels long, written anew', () => {
    expect(sent(image(4000, 3000))).toBe('jpeg 1568x1176');
    expect(sent(image(1000, 4000))).toBe('jpeg 392x1568');
    expect(sent(image(800, 600))).toBe('jpeg 800x600');
    expect(createThumbnail(() => image(4000, 3000))(PNG)).toMatchObject({ dataUrl: 'data:image/png;base64,128x96', width: 4000, height: 3000, sent: new Uint8Array(10) });
  });

  it('goes as JPEG when its PNG is too big, and is left to the file itself when it cannot be opened', () => {
    expect(sent(image(4000, 3000, PICTURE_BYTES_MAX + 1), PNG)).toBe('jpeg 1568x1176');
    expect(createThumbnail(() => image(0, 0))(PNG)).toBeNull();
  });
});
