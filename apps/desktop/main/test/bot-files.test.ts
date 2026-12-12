/** P12-M1b: files a bot remembers. Main keeps the place; names cross IPC; text is read on use only. */
import { describe, expect, it, vi } from 'vitest';
import { BOT_FILES_MAX } from '@majarra/shared';
import { BotFiles, BotStore, ThreadStore, openDatabase, runMigrations, type BotFileFs, type Orchestrator } from '@majarra/core';
import { createBotFileService, type BotFileDialogOptions } from '../src/bot-files.js';
import { createDefaultHandlers, NotFoundError } from '../src/handlers.js';

const enc = (s: string) => new TextEncoder().encode(s);

function setup(disk: Record<string, string | Uint8Array> = {}) {
  const db = openDatabase(':memory:');
  runMigrations(db);
  const bot = new BotStore(db).create({ name: 'Analyst', avatar: 'oasis' });
  const threads = new ThreadStore(db);
  const store = new BotFiles(db);
  const fs: BotFileFs & { reads: string[] } = {
    reads: [],
    lstat: async (p) => {
      const f = disk[p];
      if (f === undefined) throw new Error('ENOENT');
      return { isFile: () => true, isSymbolicLink: () => false, size: typeof f === 'string' ? enc(f).byteLength : f.byteLength };
    },
    readFile: async (p) => {
      fs.reads.push(p);
      const f = disk[p];
      if (f === undefined) throw new Error('ENOENT');
      return typeof f === 'string' ? enc(f) : f;
    },
  };
  const picks: string[][] = [];
  const dialogs: BotFileDialogOptions[] = [];
  const logs: Record<string, unknown>[] = [];
  const service = createBotFileService({
    store,
    fs,
    showOpenDialog: async (options) => {
      dialogs.push(options);
      const next = picks.shift();
      return next ? { canceled: false, filePaths: next } : { canceled: true, filePaths: [] };
    },
    locale: () => 'en',
    defaultDir: () => '/home/a/Documents',
    log: (e) => logs.push({ ...e }),
  });
  return { db, bot, threads, store, fs, picks, dialogs, logs, service, disk };
}

describe('bot files service (P12-M1b)', () => {
  it('adds picked files by name, refusing what cannot be read as text, and keeps no text', async () => {
    const { service, picks, bot, dialogs, logs, store } = setup({
      '/d/plan.md': 'The plan',
      '/d/photo.png': new Uint8Array([137, 80, 78, 71, 0]),
    });
    picks.push(['/d/plan.md', '/d/photo.png', '/d/gone.md']);
    const r = await service.add(bot.id);
    expect(r).toEqual({
      botId: bot.id,
      files: [{ id: expect.any(String) as unknown, name: 'plan.md', missing: false }],
      refused: [
        { name: 'photo.png', reason: 'not_text' },
        { name: 'gone.md', reason: 'unreadable' },
      ],
    });
    expect(JSON.stringify(r)).not.toContain('/d/');
    expect(dialogs[0]?.properties).toEqual(['openFile', 'multiSelections']);
    expect(JSON.stringify(logs)).not.toMatch(/plan|photo|\/d\//);
    expect(store.list(bot.id)[0]?.path).toBe('/d/plan.md');
    picks.push(['/d/plan.md']);
    expect((await service.add(bot.id)).refused).toEqual([{ name: 'plan.md', reason: 'duplicate' }]);
  });

  it('shows a moved file as missing, and points it at the place picked again', async () => {
    const { service, picks, bot, disk } = setup({ '/d/plan.md': 'The plan' });
    picks.push(['/d/plan.md']);
    const [file] = (await service.add(bot.id)).files;
    if (!file) throw new Error('not added');
    delete disk['/d/plan.md'];
    disk['/e/plan-v2.md'] = 'Moved plan';
    expect((await service.list(bot.id)).files).toEqual([{ id: file.id, name: 'plan.md', missing: true }]);
    picks.push(['/e/plan-v2.md']);
    expect(await service.repick(bot.id, file.id)).toEqual({ botId: bot.id, files: [{ id: file.id, name: 'plan-v2.md', missing: false }], refused: null });
    await expect(service.repick(bot.id, '00000000-0000-4000-8000-000000000009')).rejects.toThrow();
    expect((await service.remove(bot.id, file.id)).files).toEqual([]);
  });

  it('reads the files again for the first message of a new chat with the bot, and only then', async () => {
    const { service, picks, bot, threads, fs, disk } = setup({ '/d/plan.md': 'Version 1' });
    picks.push(['/d/plan.md']);
    await service.add(bot.id);
    fs.reads.length = 0;
    disk['/d/plan.md'] = 'Version 2';
    const chat = threads.create({ title: 'Chat', botId: bot.id });
    expect(await service.forNewChat(chat.id)).toEqual({ source: 'a file the person keeps for this bot', text: 'File: plan.md\nVersion 2' });
    threads.send({ threadId: chat.id, text: 'Hello' });
    expect(await service.forNewChat(chat.id)).toBeNull();
    const plain = threads.create({ title: 'Plain' });
    expect(await service.forNewChat(plain.id)).toBeNull();
    expect(fs.reads).toEqual(['/d/plan.md']);
  });

  it('stops at the limit', async () => {
    const disk = Object.fromEntries(Array.from({ length: BOT_FILES_MAX + 1 }, (_, i) => [`/d/f${String(i)}.md`, 'x']));
    const { service, picks, bot } = setup(disk);
    picks.push(Object.keys(disk));
    const r = await service.add(bot.id);
    expect(r.files).toHaveLength(BOT_FILES_MAX);
    expect(r.refused).toEqual([{ name: `f${String(BOT_FILES_MAX)}.md`, reason: 'full' }]);
  });
});

describe('botFiles.* and thread.send (P12-M1b)', () => {
  it('answers NOT_FOUND for a bot it does not know, and sends a new chat\'s files with its first message', async () => {
    const { service, picks, bot, threads } = setup({ '/d/plan.md': 'The plan' });
    picks.push(['/d/plan.md']);
    const send = vi.fn(() => ({ message: { id: 'm1' } }));
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, orchestrator: { send } as unknown as Orchestrator, botFiles: service });
    await handlers['botFiles.add']({ botId: bot.id });
    await expect(handlers['botFiles.repick']({ botId: '00000000-0000-4000-8000-000000000009', id: '00000000-0000-4000-8000-000000000009' })).rejects.toBeInstanceOf(NotFoundError);
    const chat = threads.create({ title: 'Chat', botId: bot.id });
    await handlers['thread.send']({ threadId: chat.id, text: 'Start' });
    expect(send).toHaveBeenCalledWith({ threadId: chat.id, text: 'Start', context: { source: 'a file the person keeps for this bot', text: 'File: plan.md\nThe plan' } });
  });

  it('without the service, botFiles.* are not implemented', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['botFiles.list']({ botId: '00000000-0000-4000-8000-000000000009' })).rejects.toThrow();
  });
});
