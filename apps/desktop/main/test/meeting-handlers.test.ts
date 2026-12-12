import { afterEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { MeetingStore, openDatabase, runMigrations } from '@majarra/core';
import { meetingRecordSchema } from '@majarra/shared';
import { createDefaultHandlers, NotFoundError, NotImplementedError } from '../src/handlers.js';

// P12-J3/J4: the person reads and forgets the meetings the bots recorded.

const dbs: DatabaseSync[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});

function setup() {
  const db = openDatabase(':memory:');
  runMigrations(db);
  dbs.push(db);
  const store = new MeetingStore(db);
  return { store, handlers: createDefaultHandlers({ appVersion: '0.0.0', meetings: store }) };
}

describe('meetings.* (P12-J3, P12-J4)', () => {
  it('lists series, reads one, shows a summary and forgets', async () => {
    const { store, handlers } = setup();
    const first = store.record(
      meetingRecordSchema.parse({
        series: 'Weekly marketing',
        title: 'Weekly sync',
        date: '2026-12-01',
        summary: 'Planned the launch.',
        decisions: [{ text: 'Launch on Jan 10' }],
        actions: [{ text: 'Draft the plan' }],
      }),
    );
    if ('refused' in first) throw new Error('refused');
    expect(await handlers['meetings.series']({})).toEqual({ series: [{ series: 'Weekly marketing', meetings: 1, lastHeld: '2026-12-01' }] });
    const got = await handlers['meetings.get']({ series: 'weekly marketing' });
    expect(got.decisions.map((d) => d.text)).toEqual(['Launch on Jan 10']);
    expect(got.openActions.map((a) => a.text)).toEqual(['Draft the plan']);
    expect(got.meetings).toEqual([{ id: first.meetingId, title: 'Weekly sync', heldOn: '2026-12-01', decisions: 1, actions: 1 }]);
    expect(await handlers['meetings.summary']({ id: first.meetingId })).toEqual({
      id: first.meetingId,
      series: 'Weekly marketing',
      title: 'Weekly sync',
      heldOn: '2026-12-01',
      summary: 'Planned the launch.',
    });
    expect(await handlers['meetings.forget']({ id: first.meetingId })).toEqual({ forgotten: true });
    await expect(handlers['meetings.forget']({ id: first.meetingId })).rejects.toBeInstanceOf(NotFoundError);
    await expect(handlers['meetings.summary']({ id: first.meetingId })).rejects.toBeInstanceOf(NotFoundError);
    expect(await handlers['meetings.get']({ series: 'Weekly marketing' })).toEqual({ series: 'Weekly marketing', decisions: [], openActions: [], meetings: [] });
    expect(await handlers['meetings.forgetSeries']({ series: 'Weekly marketing' })).toEqual({ forgotten: 0 });
  });

  it('without a meeting store, meetings.* are not implemented', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['meetings.series']({})).rejects.toBeInstanceOf(NotImplementedError);
  });
});
