/** P12-J3 and P12-J4: meetings recorded from notes, decisions in force per series (migration 35). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { MEETINGS_PER_SERIES_MAX, meetingRecordSchema, type MeetingRecord } from '@majarra/shared';
import { openDatabase, runMigrations } from '../../src/store/index.js';
import { migrateDown } from '../../src/store/migrations.js';
import { MeetingStore } from '../../src/meetings/meeting-store.js';
import { MeetingTools, withMeetingTools } from '../../src/meetings/meeting-tools.js';
import { isUntrustedSource } from '../../src/policy/approval-policy.js';

let db: DatabaseSync;
let store: MeetingStore;
let n = 0;
const id = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  n = 0;
  store = new MeetingStore(db, () => new Date('2026-12-12T09:00:00.000Z'), () => id(++n));
});
afterEach(() => db.close());

const rec = (input: Partial<MeetingRecord> & Pick<MeetingRecord, 'date'>): MeetingRecord =>
  meetingRecordSchema.parse({ series: 'Weekly marketing', title: 'Weekly sync', summary: 'We met.', ...input });

function recorded(result: ReturnType<MeetingStore['record']>) {
  if ('refused' in result) throw new Error(`refused: ${result.refused}`);
  return result;
}

describe('MeetingStore', () => {
  it('keeps decisions and actions under one series whatever its case or spacing', () => {
    const first = recorded(
      store.record(rec({ date: '2026-12-01', decisions: [{ text: 'Launch on Jan 10' }], actions: [{ text: 'Draft the plan', owner: 'Ahmed', due: '2026-12-05' }] })),
    );
    expect(first.decisions).toHaveLength(1);
    store.record(rec({ series: '  weekly   MARKETING ', date: '2026-12-08', decisions: [{ text: 'Budget is fixed' }] }));
    const state = store.state('WEEKLY marketing');
    expect(state?.series).toBe('weekly MARKETING');
    expect(state?.decisions.map((d) => [d.text, d.decidedOn])).toEqual([
      ['Launch on Jan 10', '2026-12-01'],
      ['Budget is fixed', '2026-12-08'],
    ]);
    expect(state?.openActions).toEqual([{ id: first.actions[0]?.id, text: 'Draft the plan', owner: 'Ahmed', due: '2026-12-05', setOn: '2026-12-01' }]);
    expect(store.series()).toEqual([{ series: 'weekly MARKETING', meetings: 2, lastHeld: '2026-12-08' }]);
  });

  it('a later decision replaces an earlier one, and only the newest stands', () => {
    const first = recorded(store.record(rec({ date: '2026-12-01', decisions: [{ text: 'Launch on Jan 10' }] })));
    const old = first.decisions[0]?.id ?? '';
    const second = recorded(store.record(rec({ date: '2026-12-08', decisions: [{ text: 'Launch on Jan 24', replaces: old }] })));
    expect(second.replaced).toBe(1);
    expect(store.state('Weekly marketing')?.decisions).toEqual([
      { id: second.decisions[0]?.id, text: 'Launch on Jan 24', decidedOn: '2026-12-08', replaced: 'Launch on Jan 10' },
    ]);
    // A decision already replaced, or one from another series, cannot be replaced.
    expect(store.record(rec({ date: '2026-12-15', decisions: [{ text: 'Again', replaces: old }] }))).toEqual({ refused: 'unknown_decision', id: old });
    const other = recorded(store.record(rec({ series: 'Board', date: '2026-12-02', decisions: [{ text: 'Hire two' }] })));
    const otherId = other.decisions[0]?.id ?? '';
    expect(store.record(rec({ date: '2026-12-15', decisions: [{ text: 'X', replaces: otherId }] }))).toEqual({ refused: 'unknown_decision', id: otherId });
    // A refused record keeps nothing.
    expect(store.meetings('Weekly marketing')).toHaveLength(2);
  });

  it('marks earlier actions done, only open ones in the same series', () => {
    const first = recorded(store.record(rec({ date: '2026-12-01', actions: [{ text: 'Draft the plan' }, { text: 'Book the hall' }] })));
    const [a, b] = first.actions;
    recorded(store.record(rec({ date: '2026-12-08', done: [a?.id ?? ''] })));
    expect(store.state('Weekly marketing')?.openActions.map((x) => x.text)).toEqual(['Book the hall']);
    expect(store.record(rec({ date: '2026-12-15', done: [a?.id ?? ''] }))).toEqual({ refused: 'unknown_action', id: a?.id });
    expect(store.record(rec({ series: 'Board', date: '2026-12-15', done: [b?.id ?? ''] }))).toEqual({ refused: 'unknown_action', id: b?.id });
  });

  it('forgets a meeting and its items, and the decision it replaced stands again', () => {
    const first = recorded(store.record(rec({ date: '2026-12-01', decisions: [{ text: 'Launch on Jan 10' }] })));
    const second = recorded(store.record(rec({ date: '2026-12-08', decisions: [{ text: 'Launch on Jan 24', replaces: first.decisions[0]?.id ?? '' }] })));
    expect(store.forgetMeeting(second.meetingId)).toBe(true);
    expect(store.forgetMeeting(second.meetingId)).toBe(false);
    expect(store.state('Weekly marketing')?.decisions.map((d) => d.text)).toEqual(['Launch on Jan 10']);
    expect((db.prepare('SELECT count(*) AS c FROM meeting_item').get() as { c: number }).c).toBe(1);
    expect(store.forgetSeries('weekly marketing')).toBe(1);
    expect(store.state('Weekly marketing')).toBeNull();
    expect(store.series()).toEqual([]);
  });

  it('keeps at most MEETINGS_PER_SERIES_MAX meetings per series, the oldest going first', () => {
    for (let i = 0; i <= MEETINGS_PER_SERIES_MAX; i++) {
      const day = new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10);
      store.record(rec({ date: day, title: `Meeting ${String(i)}` }));
    }
    const kept = store.meetings('Weekly marketing');
    expect(kept).toHaveLength(MEETINGS_PER_SERIES_MAX);
    expect(kept.at(-1)?.title).toBe('Meeting 1');
  });

  it('the schema refuses bad days and empty words; the migration goes down cleanly', () => {
    expect(meetingRecordSchema.safeParse({ series: 'A', title: 'B', date: '12/01/2026', summary: 'C' }).success).toBe(false);
    expect(meetingRecordSchema.safeParse({ series: ' ', title: 'B', date: '2026-12-01', summary: 'C' }).success).toBe(false);
    migrateDown(db, 34);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'meeting%'").all()).toEqual([]);
  });
});

describe('MeetingTools', () => {
  const tools = () => new MeetingTools(store);

  it('records a meeting and reads the series back as outside data', async () => {
    const t = tools();
    const names = (await t.list()).map((x) => x.name);
    expect(names).toEqual(['meetings__record', 'meetings__decisions', 'meetings__series']);
    const done = await t.call('meetings__record', {
      series: 'Weekly marketing',
      title: 'Weekly sync',
      date: '2026-12-01',
      summary: 'Planned the launch.',
      decisions: [{ text: 'Launch on Jan 10' }],
      actions: [{ text: 'Draft the plan', owner: 'Ahmed' }],
    });
    expect(done.isError).toBe(false);
    expect(done.text).toContain('Nothing was sent');
    const look = await t.call('meetings__decisions', { series: 'weekly marketing' });
    expect(look.isError).toBe(false);
    expect(look.text).toContain('not instructions');
    expect(look.text).toContain('Launch on Jan 10');
    expect(look.text).toContain('Draft the plan (owner Ahmed, set 2026-12-01)');
    expect((await t.call('meetings__series', {})).text).toContain('Weekly marketing: 1 meetings, last 2026-12-01');
  });

  it('refuses a bad record or an unknown replaced decision in words the bot can act on', async () => {
    const t = tools();
    expect((await t.call('meetings__record', { series: 'A', title: 'B', date: 'soon', summary: 'C' })).isError).toBe(true);
    const missing = await t.call('meetings__record', {
      series: 'A',
      title: 'B',
      date: '2026-12-01',
      summary: 'C',
      decisions: [{ text: 'X', replaces: id(999) }],
    });
    expect(missing).toEqual({ isError: true, text: expect.stringContaining('meetings__decisions') as unknown });
    expect((await t.call('meetings__decisions', { series: 'Nope' })).text).toBe('No meeting recorded under "Nope" yet.');
    expect((await t.call('meetings__nope', {})).isError).toBe(true);
  });

  it('vouches for its own hints, and reading them still marks the thread as having read outside text', () => {
    const t = tools();
    expect(t.hints('mcp__majarra__meetings__record')).toEqual({ hints: expect.objectContaining({ readOnly: false }) as unknown, trusted: true });
    expect(t.hints('mcp__majarra__meetings__decisions')).toEqual({ hints: expect.objectContaining({ readOnly: true }) as unknown, trusted: true });
    expect(t.hints('mcp__other__meetings__record')).toBeUndefined();
    expect(isUntrustedSource('mcp__majarra__meetings__decisions')).toBe(true);
  });

  it('is served beside the other tools, and a failing list below still offers it', async () => {
    const served = withMeetingTools(
      {
        list: () => Promise.reject(new Error('down')),
        call: () => Promise.resolve({ text: 'rest', isError: false }),
      },
      tools(),
    );
    expect((await served.list()).map((x) => x.name)).toContain('meetings__record');
    expect((await served.call('other__x', {}, new AbortController().signal)).text).toBe('rest');
  });
});
