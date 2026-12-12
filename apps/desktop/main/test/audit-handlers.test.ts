/** P4-B3: secret, bot and room changes go to the audit log; audit.list reads it, read-only. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import {
  AuditLog,
  BotStore,
  RoomStore,
  SecretStore,
  ThreadStore,
  createRedactor,
  openDatabase,
  runMigrations,
  type SecretCipher,
} from '@majarra/core';
import { NotImplementedError, createDefaultHandlers } from '../src/handlers.js';
import { auditCopyName, createAuditSaver, type AuditCopy, type SaveDialogOptions } from '../src/audit-export.js';
import { createAuditAppendedSender, type PushTarget } from '../src/run-events.js';
import { createIpcDispatcher } from '../src/ipc-router.js';

const VALUE = `vault-only/${'Qm9vbXNoYWth'}+value=`;
const cipher: SecretCipher = {
  isAvailable: async () => true,
  encrypt: async (plain) => Buffer.from(`v10${Buffer.from(plain).toString('hex')}`),
  decrypt: async (blob) => ({ value: Buffer.from(blob.subarray(3).toString(), 'hex').toString(), shouldReEncrypt: false }),
};

let db: DatabaseSync;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
});
afterEach(() => db.close());

const NOW = new Date(2026, 11, 11, 9, 30);

async function setup(saveAuditCopy?: (copy: AuditCopy) => Promise<boolean>) {
  const secrets = new SecretStore({ db, cipher });
  await secrets.open();
  const audit = new AuditLog({ db, redactor: createRedactor(() => secrets.knownValues()) });
  const handlers = createDefaultHandlers({
    appVersion: '0.0.0',
    threads: new ThreadStore(db),
    secrets,
    bots: new BotStore(db),
    rooms: new RoomStore(db),
    audit,
    now: () => NOW,
    ...(saveAuditCopy && { saveAuditCopy }),
  });
  return { handlers, audit };
}

describe('audit log handlers (P4-B3)', () => {
  it('records secret saves and deletes by label, never the value', async () => {
    const { handlers } = await setup();
    await handlers['secret.put']({ label: 'openai', value: VALUE });
    await handlers['secret.delete']({ label: 'openai' });
    // Nothing deleted: nothing recorded.
    await handlers['secret.delete']({ label: 'openai' });
    const page = await handlers['audit.list']({ limit: 10 });
    expect(page.events.map((e) => [e.kind, e.summary])).toEqual([
      ['secret_delete', 'openai'],
      ['secret_put', 'openai'],
    ]);
    expect(JSON.stringify(db.prepare('SELECT * FROM audit_event').all())).not.toContain(VALUE);
  });

  it('records bot and room changes, and pages newest first', async () => {
    const { handlers } = await setup();
    const bot = await handlers['bot.create']({ name: 'Researcher', avatar: 'oasis' });
    await handlers['bot.update']({ botId: bot.id, name: 'الباحث', rolePrompt: 'Be brief' });
    const room = await handlers['room.create']({ name: 'Team', memberIds: [bot.id] });
    await handlers['room.update']({ roomId: room.id, name: 'الفريق' });
    await handlers['room.delete']({ roomId: room.id });
    await handlers['bot.delete']({ botId: bot.id });

    const dispatch = createIpcDispatcher(handlers);
    const first = await dispatch('audit.list', { limit: 4 });
    expect(first).toMatchObject({ ok: true, data: { hasMore: true } });
    if (!first.ok) throw new Error('unreachable');
    const data = first.data as { events: { id: number; kind: string; summary: string; botId: string | null; roomId: string | null }[] };
    expect(data.events.map((e) => [e.kind, e.summary])).toEqual([
      ['bot_change', 'deleted'],
      ['room_change', 'deleted'],
      ['room_change', 'updated: الفريق (name)'],
      ['room_change', 'created: Team'],
    ]);
    expect(data.events[0]?.botId).toBe(bot.id);
    expect(data.events[1]?.roomId).toBe(room.id);
    const rest = await handlers['audit.list']({ limit: 4, before: data.events.at(-1)?.id });
    expect(rest).toEqual({
      events: [
        expect.objectContaining({ kind: 'bot_change', summary: 'updated: الباحث (name, rolePrompt)' }),
        expect.objectContaining({ kind: 'bot_change', summary: 'created: Researcher' }),
      ],
      hasMore: false,
    });
  });

  it('audit.list is not implemented without an audit log', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['audit.list']({ limit: 1 })).rejects.toBeInstanceOf(NotImplementedError);
  });

  it('drops an entry of the wrong shape rather than passing it on', async () => {
    const handlers = createDefaultHandlers({
      appVersion: '0.0.0',
      audit: {
        record: () => true,
        range: () => [],
        list: () => ({
          events: [
            { id: 1, at: 'x', kind: 'tool_call', threadId: null, runId: null, botId: null, roomId: null, summary: 'ok' },
            { id: 2, at: 'x', kind: 'made_up' as 'tool_call', threadId: null, runId: null, botId: null, roomId: null, summary: 'bad' },
          ],
          hasMore: false,
        }),
      },
    });
    await expect(handlers['audit.list']({ limit: 5 })).resolves.toEqual({
      events: [{ id: 1, at: 'x', kind: 'tool_call', threadId: null, runId: null, botId: null, roomId: null, summary: 'ok' }],
      hasMore: false,
    });
  });
});

describe('logbook filters, export and live push (P4-F1)', () => {
  async function team(handlers: Awaited<ReturnType<typeof setup>>['handlers']) {
    const a = await handlers['bot.create']({ name: 'Rawi', avatar: 'oasis' });
    const b = await handlers['bot.create']({ name: 'Najm', avatar: 'sky' });
    await handlers['secret.put']({ label: 'openai', value: VALUE });
    await handlers['bot.update']({ botId: a.id, name: 'Rawi', rolePrompt: 'x' });
    return { a, b };
  }

  it('audit.list filters by kind and by bot', async () => {
    const { handlers } = await setup();
    const { a, b } = await team(handlers);
    const keys = await handlers['audit.list']({ limit: 10, kinds: ['secret_put', 'secret_delete'] });
    expect(keys.events.map((e) => e.kind)).toEqual(['secret_put']);
    const rawi = await handlers['audit.list']({ limit: 10, botId: a.id });
    expect(rawi.events.map((e) => e.summary)).toEqual(['updated: Rawi (name, rolePrompt)', 'created: Rawi']);
    const najm = await handlers['audit.list']({ limit: 1, botId: b.id, kinds: ['bot_change'] });
    expect(najm).toEqual({ events: [expect.objectContaining({ summary: 'created: Najm' })], hasMore: false });
  });

  it('audit.export writes the filtered window as JSON through main, redacted, and says how many', async () => {
    const copies: AuditCopy[] = [];
    const { handlers } = await setup(async (copy) => {
      copies.push(copy);
      return true;
    });
    const { a } = await team(handlers);
    const all = await handlers['audit.list']({ limit: 10 });
    const ids = all.events.map((e) => e.id);
    const answer = await handlers['audit.export']({ from: Math.min(...ids), through: Math.max(...ids), botId: a.id });
    expect(answer).toEqual({ saved: true, count: 2 });
    expect(copies).toHaveLength(1);
    expect(copies[0]?.suggestedName).toBe('majarra-logbook-2026-12-11.json');
    const file = JSON.parse(copies[0]?.json ?? '{}') as { format: string; count: number; filter: unknown; entries: { summary: string }[] };
    expect(file).toMatchObject({ format: 'majarra-logbook', count: 2, filter: { kinds: 'all', botId: a.id } });
    expect(file.entries.map((e) => e.summary)).toEqual(['updated: Rawi (name, rolePrompt)', 'created: Rawi']);
    expect(copies[0]?.json).not.toContain(VALUE);
    // An older window than what is on screen is all the copy holds.
    const narrow = await handlers['audit.export']({ from: Math.min(...ids), through: Math.min(...ids) });
    expect(narrow).toEqual({ saved: true, count: 1 });
  });

  it('a closed dialog saves nothing; without a saver export is not implemented', async () => {
    const { handlers } = await setup(async () => false);
    await team(handlers);
    await expect(handlers['audit.export']({ from: 1, through: 9 })).resolves.toEqual({ saved: false, count: 0 });
    const plain = (await setup()).handlers;
    await expect(plain['audit.export']({ from: 1, through: 1 })).rejects.toBeInstanceOf(NotImplementedError);
  });

  it('the saver asks with a native dialog in the UI language and writes only where the person chose', async () => {
    const asked: SaveDialogOptions[] = [];
    const writes: [string, string][] = [];
    let answer = { canceled: false, filePath: '/home/me/Documents/log.json' };
    const save = createAuditSaver({
      showSaveDialog: async (o) => {
        asked.push(o);
        return answer;
      },
      writeFile: async (p, c) => {
        writes.push([p, c]);
      },
      locale: () => 'ar',
      defaultDir: () => '/home/me/Documents',
    });
    await expect(save({ suggestedName: auditCopyName(NOW), json: '{}' })).resolves.toBe(true);
    expect(asked[0]).toMatchObject({ title: 'حفظ نسخة من السجل', defaultPath: '/home/me/Documents/majarra-logbook-2026-12-11.json' });
    expect(writes).toEqual([['/home/me/Documents/log.json', '{}']]);
    // A name that is not a plain file name is not used for the default path.
    await save({ suggestedName: '../../etc/passwd', json: '{}' });
    expect(asked[1]?.defaultPath).toBe('/home/me/Documents/majarra-logbook.json');
    answer = { canceled: true, filePath: '' };
    await expect(save({ suggestedName: 'x.json', json: '{}' })).resolves.toBe(false);
    expect(writes).toHaveLength(2);
  });

  it('pushes each stored entry on audit.appended, checked, to live windows only', async () => {
    const sent: [string, unknown][] = [];
    const live: PushTarget = { isDestroyed: () => false, send: (c, p) => sent.push([c, p]) };
    const dead: PushTarget = { isDestroyed: () => true, send: vi.fn() };
    const drops: unknown[] = [];
    const push = createAuditAppendedSender(() => [live, dead], { onDrop: (i) => drops.push(i) });
    const audit = new AuditLog({ db, redactor: createRedactor(() => [VALUE]), onRecord: push });
    audit.record({ kind: 'secret_put', summary: `label ${VALUE}` });
    expect(sent).toEqual([['audit.appended', expect.objectContaining({ id: 1, kind: 'secret_put', summary: 'label ‹secret:vault›' })]]);
    push({ id: 2, at: 'x', kind: 'made_up', threadId: null, runId: null, botId: null, roomId: null, summary: 'leak' } as never);
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(drops)).not.toContain('leak');
    expect(dead.send).not.toHaveBeenCalled();
  });
});
