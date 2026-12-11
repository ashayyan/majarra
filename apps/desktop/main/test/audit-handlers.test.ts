/** P4-B3: secret, bot and room changes go to the audit log; audit.list reads it, read-only. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
import { createIpcDispatcher } from '../src/ipc-router.js';

const VALUE = `vault-only/${'Qm9vbXNoYWth'}+value=`;
const cipher: SecretCipher = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from(`v10${Buffer.from(plain).toString('hex')}`),
  decrypt: (blob) => Buffer.from(blob.subarray(3).toString(), 'hex').toString(),
};

let db: DatabaseSync;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
});
afterEach(() => db.close());

function setup() {
  const secrets = new SecretStore({ db, cipher });
  const audit = new AuditLog({ db, redactor: createRedactor(() => secrets.knownValues()) });
  const handlers = createDefaultHandlers({
    appVersion: '0.0.0',
    threads: new ThreadStore(db),
    secrets,
    bots: new BotStore(db),
    rooms: new RoomStore(db),
    audit,
  });
  return { handlers, audit };
}

describe('audit log handlers (P4-B3)', () => {
  it('records secret saves and deletes by label, never the value', async () => {
    const { handlers } = setup();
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
    const { handlers } = setup();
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
