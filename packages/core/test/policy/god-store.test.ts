/** God mode sessions, their report and their parked steps (tables god_session and god_entry, v59). */
import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { godEntrySchema } from '@majarra/shared';
import { GOD_SEAL_LABEL, GodStore, godSealKey, type GodSession, type NewGodEntry } from '../../src/policy/god-store.js';
import { createRedactor } from '../../src/secrets/redact.js';
import { SecretStoreError } from '../../src/secrets/secret-store.js';
import { up, fullV58 } from '../store/full-v58.js';

const S1 = '11111111-1111-4111-8111-111111111111';
const S2 = '22222222-2222-4222-8222-222222222222';
const MACHINE = '33333333-3333-4333-8333-333333333333';
const SNAP = '44444444-4444-4444-8444-444444444444';
const AT = '2026-12-24T10:00:00.000Z';
const KEY = randomBytes(32);
const CALL = 'a'.repeat(64);
const OTHER_CALL = 'b'.repeat(64);
const THIRD_CALL = 'c'.repeat(64);
const VAULT_VALUE = 'correct-horse-battery';

let db: DatabaseSync;
let log: string[];
let store: GodStore;

const session = (over: Partial<GodSession> = {}): GodSession => ({
  id: S1,
  scope: { kind: 'chat', threadId: 't1' },
  jobId: 'j1',
  target: { kind: 'pc' },
  startedAt: AT,
  endsAt: '2026-12-24T22:00:00.000Z',
  leftMs: null,
  untilJobEnd: true,
  cap: 100,
  currency: 'SAR',
  spent: 0,
  status: 'on',
  ended: null,
  endedAt: null,
  heartbeatAt: AT,
  bootId: 'boot-1',
  appVersion: '1.2.3',
  ...over,
});
const entry = (over: Partial<NewGodEntry> = {}): NewGodEntry => ({ sessionId: S1, kind: 'done', threadId: 't1', text: 'Built the app', ...over });
const open = (key: Uint8Array = KEY): GodStore =>
  new GodStore({ db, key, redactor: createRedactor(() => [VAULT_VALUE]), now: () => new Date(AT), log: (e) => log.push(e.sessionId) });

beforeEach(() => {
  db = fullV58();
  up(db, 59);
  log = [];
  store = open();
});
afterEach(() => db.close());

describe('sessions', () => {
  it('gives back every field of a session after the app is opened again', () => {
    const onServer = session({
      id: S2,
      scope: { kind: 'bot', botId: 'b1' },
      jobId: null,
      target: { kind: 'machine', machineId: MACHINE },
      untilJobEnd: false,
      leftMs: 90_000,
      status: 'paused',
      spent: 12.34,
    });
    store.save(session());
    store.save(onServer);
    expect(open().open()).toEqual([session(), onServer]);
    expect(log).toEqual([]);
  });

  it('saving again changes the session and keeps its report', () => {
    store.save(session());
    store.add(entry());
    store.save(session({ spent: 40, heartbeatAt: '2026-12-24T10:01:00.000Z' }));
    expect(store.open()).toEqual([session({ spent: 40, heartbeatAt: '2026-12-24T10:01:00.000Z' })]);
    expect(store.entries(S1, 10)).toHaveLength(1);
  });

  it('an ended session is not open, and is still there for its report and the list of past ones', () => {
    store.save(session());
    store.save(session({ id: S2, startedAt: '2026-12-24T11:00:00.000Z' }));
    const done = session({ status: 'ended', ended: 'done', endedAt: AT });
    store.save(done);
    expect(store.open().map((s) => s.id)).toEqual([S2]);
    expect(store.get(S1)).toEqual(done);
    expect(store.history(10).map((s) => s.id)).toEqual([S2, S1]);
    expect(store.history(1).map((s) => s.id)).toEqual([S2]);
    expect(store.get('nothing')).toBeUndefined();
  });

  it('a changed ends_at breaks the seal and the session is dropped and logged', () => {
    store.save(session());
    store.save(session({ id: S2 }));
    db.prepare("UPDATE god_session SET ends_at = '2027-12-24T22:00:00.000Z' WHERE id = ?").run(S1);
    expect(store.open().map((s) => s.id)).toEqual([S2]);
    expect(log).toEqual([S1]);
    expect(store.get(S1)).toMatchObject({ status: 'ended', ended: 'broken_seal', endedAt: AT });
    // Dropped for good, and said once.
    expect(store.open().map((s) => s.id)).toEqual([S2]);
    expect(log).toEqual([S1]);
  });

  it('every column is under the seal', () => {
    const changes: Record<string, string | number | null> = {
      scope_kind: null, thread_id: 't2', bot_id: null, job_id: null, target_kind: null, machine_id: null, started_at: 'x', ends_at: 'x', left_ms: 5,
      until_job_end: 0, cap: 9_999, currency: 'USD', spent: 1, status: 'paused', ended: null, ended_at: 'x', heartbeat_at: 'x', boot_id: 'x', app_version: 'x',
    };
    const columns = (db.prepare('PRAGMA table_info(god_session)').all() as { name: string }[]).map((c) => c.name).filter((c) => c !== 'id' && c !== 'seal');
    expect(Object.keys(changes).sort()).toEqual([...columns].sort());
    // These four cannot change alone: a CHECK of the table ties them to another column.
    const tied = new Set(['scope_kind', 'bot_id', 'target_kind', 'machine_id', 'ended']);
    for (const column of columns.filter((c) => !tied.has(c))) {
      store.save(session());
      db.prepare(`UPDATE god_session SET ${column} = ? WHERE id = ?`).run(changes[column] ?? null, S1);
      expect(store.open(), column).toEqual([]);
      db.prepare('DELETE FROM god_session').run();
    }
    store.save(session());
    db.prepare("UPDATE god_session SET scope_kind = 'bot', thread_id = NULL, bot_id = 'b1' WHERE id = ?").run(S1);
    expect(store.open()).toEqual([]);
    db.prepare('DELETE FROM god_session').run();
    store.save(session());
    db.prepare("UPDATE god_session SET target_kind = 'machine', machine_id = ? WHERE id = ?").run(MACHINE, S1);
    expect(store.open()).toEqual([]);
  });

  it('a session that ended cannot be opened again by hand, nor a seal moved to another session', () => {
    store.save(session({ status: 'ended', ended: 'person', endedAt: AT }));
    db.prepare("UPDATE god_session SET status = 'on', ended = NULL, ended_at = NULL WHERE id = ?").run(S1);
    expect(store.open()).toEqual([]);
    store.save(session({ id: S2 }));
    db.prepare('UPDATE god_session SET id = ? WHERE id = ?').run(SNAP, S2);
    expect(store.open()).toEqual([]);
    expect(log).toEqual([S1, SNAP]);
  });

  it('another key does not open it', () => {
    store.save(session());
    expect(open(randomBytes(32)).open()).toEqual([]);
    expect(log).toEqual([S1]);
  });
});

describe('the seal key', () => {
  it('is made once, kept in the vault and read again', async () => {
    const values = new Map<string, string>();
    const vault = {
      get: (label: string) => values.get(label) ?? null,
      put: (label: string, value: string) => Promise.resolve(void values.set(label, value)),
    };
    const first = await godSealKey(vault);
    expect(first).toHaveLength(32);
    expect(values.get(GOD_SEAL_LABEL)).toBe(first.toString('hex'));
    expect(await godSealKey(vault)).toEqual(first);
    values.set(GOD_SEAL_LABEL, 'not a key');
    expect(await godSealKey(vault)).toHaveLength(32);
    expect(values.get(GOD_SEAL_LABEL)).toMatch(/^[0-9a-f]{64}$/);
  });

  // Windows writes the key of its vault up to 10 s after the very first start: a crash before that
  // leaves a seal nobody can read, and without a new one no session would outlive the app again.
  it('is made anew, and kept, when the saved one cannot be read any more', async () => {
    let saved: string | undefined;
    const vault = {
      get: () => {
        if (saved === undefined) throw new SecretStoreError('DECRYPT_FAILED');
        return saved;
      },
      put: (_label: string, value: string) => Promise.resolve(void (saved = value)),
    };
    const key = await godSealKey(vault);
    expect(key).toHaveLength(32);
    expect(await godSealKey(vault)).toEqual(key);
  });

  it('is not made while there is no vault', async () => {
    const put = vi.fn(() => Promise.resolve());
    const vault = {
      get: () => {
        throw new SecretStoreError('SECRET_STORE_UNAVAILABLE');
      },
      put,
    };
    await expect(godSealKey(vault)).rejects.toMatchObject({ code: 'SECRET_STORE_UNAVAILABLE' });
    expect(put).not.toHaveBeenCalled();
  });
});

describe('entries', () => {
  beforeEach(() => store.save(session()));

  it('keeps the report in the order things happened, the latest when there are more', () => {
    for (const text of ['one', 'two', 'three']) store.add(entry({ text }));
    expect(store.entries(S1, 10).map((e) => e.text)).toEqual(['one', 'two', 'three']);
    expect(store.entries(S1, 2).map((e) => e.text)).toEqual(['two', 'three']);
    expect(store.entries(S2, 10)).toEqual([]);
  });

  it('a secret in an entry is stored masked', () => {
    const e = store.add(
      entry({
        kind: 'parked',
        parked: 'login',
        text: `Sign in with ${VAULT_VALUE}`,
        why: 'the key sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA does not work',
        about: VAULT_VALUE,
        pageUrl: `https://example.com/login?next=1&token=${VAULT_VALUE}`,
      }),
    );
    store.answer(e.id, 'text', `use ${VAULT_VALUE}`);
    store.add(entry({ kind: 'snapshot', snapshot: { id: SNAP, of: 'folder', path: `/home/me/${VAULT_VALUE}`, kept: '/data' } }));
    const everything = JSON.stringify(db.prepare('SELECT * FROM god_entry').all());
    expect(everything).not.toContain(VAULT_VALUE);
    expect(everything).not.toContain('sk-ant-api03-AAAA');
    expect(everything).toContain(SNAP);
  });

  it('a secret cut by the length limit is masked before the cut', () => {
    const e = store.add(entry({ text: `${'x'.repeat(290)}${VAULT_VALUE}` }));
    expect(e.text.length).toBeLessThanOrEqual(300);
    expect(e.text).not.toContain(VAULT_VALUE.slice(0, 8));
  });

  it('long text and a very long path are cut to what the table and the window take', () => {
    const e = store.add(entry({ kind: 'snapshot', text: 'y'.repeat(900), why: 'w'.repeat(900), about: 'z'.repeat(900), snapshot: { id: SNAP, of: 'file', path: `/${'\u0001'.repeat(5_000)}`, kept: '\u0001'.repeat(5_000) } }));
    expect([e.text.length, e.why?.length, e.about?.length]).toEqual([300, 300, 200]);
    expect(e.snapshot?.id).toBe(SNAP);
  });

  it('an entry has every field the window is sent', () => {
    const e = store.add(entry({ kind: 'parked', parked: 'login', about: 'example.com', pageUrl: 'https://example.com/login', itemPosition: 2, threadId: null }));
    const { sessionId, pageUrl, answerText, snapshot, ...forWindow } = e;
    expect(godEntrySchema.parse(forWindow)).toMatchObject({ parked: 'login', about: 'example.com', hasPage: true, itemPosition: 2, answer: null, snapshotId: null });
    expect([sessionId, pageUrl, answerText, snapshot]).toEqual([S1, 'https://example.com/login', null, null]);
  });

  it('an allowed step lets its own call through, once and in its own session', () => {
    store.save(session({ id: S2 }));
    const step = store.add(entry({ kind: 'parked', parked: 'step', text: 'Force push', fingerprint: CALL }));
    expect(store.takeAllowed(S1, CALL)).toBe(false);
    store.answer(step.id, 'allow');
    expect(store.takeAllowed(S1, OTHER_CALL)).toBe(false);
    expect(store.takeAllowed(S2, CALL)).toBe(false);
    expect(open().takeAllowed(S1, CALL)).toBe(true);
    expect(store.takeAllowed(S1, CALL)).toBe(false);
  });

  it.each(['skip', 'done', 'text'] as const)('the answer %s lets nothing through', (answer) => {
    const step = store.add(entry({ kind: 'parked', parked: 'step', text: 'Force push', fingerprint: CALL }));
    store.answer(step.id, answer);
    expect(store.takeAllowed(S1, CALL)).toBe(false);
  });

  it.each([
    ['a yes nobody gave', "UPDATE god_entry SET answer = 'allow' WHERE id = @step", CALL],
    ['another call under the yes', `UPDATE god_entry SET fingerprint = '${OTHER_CALL}' WHERE id = @allowed`, OTHER_CALL],
    ['the yes of another step', "UPDATE god_entry SET answer = 'allow', fingerprint = (SELECT fingerprint FROM god_entry WHERE id = @allowed) WHERE id = @step", CALL],
  ])('a row changed by hand is not a yes: %s', (_name, sql, asked) => {
    const step = store.add(entry({ kind: 'parked', parked: 'step', text: 'Force push', fingerprint: CALL }));
    const allowed = store.add(entry({ kind: 'parked', parked: 'step', text: 'Publish', fingerprint: THIRD_CALL }));
    store.answer(allowed.id, 'allow');
    db.exec(sql.replaceAll('@step', `'${step.id}'`).replaceAll('@allowed', `'${allowed.id}'`));
    expect(store.takeAllowed(S1, asked)).toBe(false);
  });

  it('a yes moved to another session is not one there', () => {
    store.save(session({ id: S2 }));
    const step = store.add(entry({ kind: 'parked', parked: 'step', text: 'Force push', fingerprint: CALL }));
    store.answer(step.id, 'allow');
    db.prepare('UPDATE god_entry SET session_id = ? WHERE id = ?').run(S2, step.id);
    expect(store.takeAllowed(S2, CALL)).toBe(false);
  });

  it('pending holds parked steps without an answer, and one answer is final', () => {
    const step = store.add(entry({ kind: 'parked', parked: 'step', text: 'Force push', fingerprint: CALL }));
    const login = store.add(entry({ kind: 'parked', parked: 'login', text: 'Sign in' }));
    const done = store.add(entry());
    expect(store.pending(S1).map((e) => e.id)).toEqual([step.id, login.id]);
    expect(store.answer(step.id, 'allow')).toBe(true);
    expect(store.answer(step.id, 'skip')).toBe(false);
    expect(store.answer(done.id, 'done')).toBe(false);
    expect(store.answer('nothing', 'done')).toBe(false);
    expect(store.pending(S1).map((e) => e.id)).toEqual([login.id]);
    expect(store.entries(S1, 10)[0]).toMatchObject({ answer: 'allow', answerText: null });
    expect(store.answer(login.id, 'text', 'Use the second account')).toBe(true);
    expect(store.entries(S1, 10)[1]).toMatchObject({ answer: 'text', answerText: 'Use the second account' });
  });

  it('says how the latest of the same call was answered', () => {
    expect(store.parkedBefore(S1, CALL)).toBeUndefined();
    const step = store.add(entry({ kind: 'parked', parked: 'step', text: 'Force push', fingerprint: CALL }));
    expect(store.parkedBefore(S1, CALL)).toBeNull();
    expect(store.parkedBefore(S1, OTHER_CALL)).toBeUndefined();
    store.answer(step.id, 'skip');
    expect(store.parkedBefore(S1, CALL)).toBe('skip');
  });

  it('isAllowed looks, and takeAllowed uses it up', () => {
    const step = store.add(entry({ kind: 'parked', parked: 'step', text: 'Force push', fingerprint: CALL }));
    store.answer(step.id, 'allow');
    expect([store.isAllowed(S1, CALL), store.isAllowed(S1, CALL), store.takeAllowed(S1, CALL)]).toEqual([true, true, true]);
    expect([store.isAllowed(S1, CALL), store.takeAllowed(S1, CALL)]).toEqual([false, false]);
  });
});

describe('a purchase under way', () => {
  beforeEach(() => store.save(session()));
  const buy = (fingerprint: string) => store.add(entry({ kind: 'bought', text: 'Buy a domain', fingerprint }));

  it('is known by its own call until it is known how it ended', () => {
    const one = buy(CALL);
    expect([store.isBuying(S1, CALL), store.isBuying(S1, OTHER_CALL)]).toEqual([true, false]);
    store.bought(one.id);
    expect(store.isBuying(S1, CALL)).toBe(false);
    expect(store.loseSight(S1)).toEqual([]);
  });

  it('nobody can tell how it ended: said once, and still not made again', () => {
    const [one, two] = [buy(CALL), buy(OTHER_CALL)];
    expect(store.loseSight(S1, one.id).map((e) => e.id)).toEqual([one.id]);
    expect(store.loseSight(S1)).toMatchObject([{ id: two.id, why: 'It is not known whether this went through.' }]);
    expect(store.loseSight(S1)).toEqual([]);
    expect(store.isBuying(S1, CALL)).toBe(true);
  });
});
