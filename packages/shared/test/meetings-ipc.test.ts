import { describe, expect, it } from 'vitest';
import { meetingResponseSchemas, meetingSeriesKey, parseIpcRequest } from '../src/index.js';

const ID = '00000000-0000-4000-8000-000000000001';

describe('meetings IPC (P12-J3, P12-J4)', () => {
  it('reads and forgets by series name or meeting id, and takes nothing else', () => {
    expect(parseIpcRequest('meetings.series', {}).ok).toBe(true);
    expect(parseIpcRequest('meetings.get', { series: 'Weekly marketing' }).ok).toBe(true);
    expect(parseIpcRequest('meetings.get', { series: '  ' }).ok).toBe(false);
    expect(parseIpcRequest('meetings.summary', { id: ID }).ok).toBe(true);
    expect(parseIpcRequest('meetings.forget', { id: 'one' }).ok).toBe(false);
    expect(parseIpcRequest('meetings.forgetSeries', { series: 'Board', all: true }).ok).toBe(false);
  });

  it('answers hold days, words and counts', () => {
    const got = {
      series: 'Weekly marketing',
      decisions: [{ id: ID, text: 'Launch on Jan 24', decidedOn: '2026-12-08', replaced: 'Launch on Jan 10' }],
      openActions: [{ id: ID, text: 'Draft the plan', owner: 'Ahmed', setOn: '2026-12-01' }],
      meetings: [{ id: ID, title: 'Weekly sync', heldOn: '2026-12-08', decisions: 1, actions: 0 }],
    };
    expect(meetingResponseSchemas['meetings.get'].safeParse(got).success).toBe(true);
    expect(meetingResponseSchemas['meetings.get'].safeParse({ ...got, notes: 'raw transcript' }).success).toBe(false);
  });

  it('matches a series whatever its case or spacing', () => {
    expect(meetingSeriesKey('  Weekly   MARKETING ')).toBe(meetingSeriesKey('weekly marketing'));
  });
});
