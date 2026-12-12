import { describe, expect, it, vi } from 'vitest';
import { openDatabase, runMigrations } from '../../src/index.js';
import {
  BRIEF_CHAT_QUERY,
  BRIEF_NOTES_QUERY,
  briefDue,
  briefFirst,
  localDayOf,
  MorningBrief,
  OFFER_MAIL_QUERY,
  readChatItems,
  readNoteItems,
  WAITING_JOBS_SQL,
} from '../../src/index.js';

/** P12-G4: the morning brief, made without a model, once a day at a set time. */
const at = (h: number, m = 0, day = 12) => new Date(2026, 11, day, h, m);

describe('briefDue (P12-G4)', () => {
  it('is due once a day after the set local time, and never when off', () => {
    const on = { enabled: true, time: '08:00' };
    expect(briefDue(at(7, 59), on, null)).toBe(false);
    expect(briefDue(at(8, 0), on, null)).toBe(true);
    expect(briefDue(at(13, 30), on, '2026-12-11')).toBe(true);
    expect(briefDue(at(13, 30), on, '2026-12-12')).toBe(false);
    expect(briefDue(at(8, 5, 13), on, '2026-12-12')).toBe(true);
    expect(briefDue(at(9, 0), { enabled: false, time: '08:00' }, null)).toBe(false);
    expect(briefDue(at(9, 0), { enabled: true, time: '8am' }, null)).toBe(false);
    expect(localDayOf(at(0, 1, 3))).toBe('2026-12-03');
  });
});

describe('MorningBrief (P12-G4)', () => {
  const now = at(8, 0);
  const iso = (d: Date) => d.toISOString();
  const calendar = vi.fn(async () => ({
    structuredContent: {
      items: [
        { id: 'b', summary: 'Board review', start: { dateTime: iso(at(15)) } },
        { id: 'a', summary: 'Weekly sync', start: { dateTime: iso(at(10)) } },
        { id: 'c', summary: 'Tomorrow thing', start: { dateTime: iso(at(10, 0, 13)) } },
        { id: 'd', summary: 'Earlier', start: { dateTime: iso(at(7)) } },
      ],
    },
  }));
  const mail = vi.fn(async () => ({ structuredContent: { threads: [{ id: 't1', subject: 'Report due by Thursday' }, { id: 't2', subject: 'Report due by Thursday' }] } }));

  it("lists today's meetings still to come, deadlines in mail and jobs waiting", async () => {
    const brief = await new MorningBrief({ sources: () => ({ calendar, mail }), waiting: () => 2, now: () => now }).make();
    expect(brief).toEqual({
      day: '2026-12-12',
      madeAt: iso(now),
      meetings: [
        { title: 'Weekly sync', at: iso(at(10)) },
        { title: 'Board review', at: iso(at(15)) },
      ],
      deadlines: ['Report due by Thursday'],
      waiting: 2,
      messages: [],
      notes: [],
      first: [
        { kind: 'waiting', title: null, at: null },
        { kind: 'meeting', title: 'Weekly sync', at: iso(at(10)) },
        { kind: 'deadline', title: 'Report due by Thursday', at: null },
      ],
      calendar: true,
      mail: true,
      chat: false,
      notebook: false,
    });
    expect(calendar).toHaveBeenCalledWith(iso(now), iso(new Date(2026, 11, 12, 23, 59, 59, 999)), expect.any(AbortSignal));
    expect(mail).toHaveBeenCalledWith(OFFER_MAIL_QUERY, expect.any(AbortSignal));
  });

  it('marks a source that failed or is not connected as unread, and still makes a brief', async () => {
    const brief = await new MorningBrief({
      sources: () => ({ calendar: async () => Promise.reject(new Error('offline')) }),
      waiting: () => {
        throw new Error('db closed');
      },
      now: () => now,
    }).make();
    expect(brief).toMatchObject({ meetings: [], deadlines: [], waiting: 0, first: [], calendar: false, mail: false });
  });

  it('counts blocked jobs', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    expect((db.prepare(WAITING_JOBS_SQL).get() as { n: number }).n).toBe(0);
    db.close();
  });
});

describe('chief of staff (P12-G5)', () => {
  const now = at(8, 0);
  const iso = (d: Date) => d.toISOString();

  it('reads Slack messages to the person and Notion pages with action items, and puts three things first', async () => {
    const chat = vi.fn(async () => ({
      structuredContent: {
        messages: [
          { ts: '1', channel: { name: 'launch' }, text: 'Can you sign off the press note today?' },
          { ts: '2', channel: 'D123', text: 'Can you sign off the press note today?' },
          { ts: '3', channel_name: '#design', text: 'New logo  ready\nfor review' },
          { ts: '4', text: '' },
        ],
      },
    }));
    const notes = vi.fn(async () => ({ content: [{ type: 'text', text: JSON.stringify({ results: [{ title: 'Launch sync notes' }, { name: 'Q1 plan' }, { id: 'x' }] }) }] }));
    const calendar = async () => ({ structuredContent: { items: [{ id: 'a', summary: 'Weekly sync', start: { dateTime: iso(at(9, 30)) } }] } });
    const brief = await new MorningBrief({ sources: () => ({ calendar, chat, notes }), waiting: () => 0, now: () => now }).make();
    expect(chat).toHaveBeenCalledWith(BRIEF_CHAT_QUERY, expect.any(AbortSignal));
    expect(notes).toHaveBeenCalledWith(BRIEF_NOTES_QUERY, expect.any(AbortSignal));
    expect(brief.messages).toEqual([
      { where: 'launch', text: 'Can you sign off the press note today?' },
      { where: 'design', text: 'New logo ready for review' },
    ]);
    expect(brief.notes).toEqual(['Launch sync notes', 'Q1 plan']);
    expect(brief).toMatchObject({ chat: true, notebook: true });
    expect(brief.first).toEqual([
      { kind: 'meeting', title: 'Weekly sync', at: iso(at(9, 30)) },
      { kind: 'message', title: 'Can you sign off the press note today?', at: null },
      { kind: 'note', title: 'Launch sync notes', at: null },
    ]);
  });

  it('keeps a meeting more than two hours away out of the first things', () => {
    const first = briefFirst({ waiting: 0, meetings: [{ title: 'Later', at: iso(at(10, 1)) }], deadlines: [], messages: [], notes: [] }, now);
    expect(first).toEqual([]);
  });

  it('marks a failed chat or notes read as unread, and reads nothing from an error answer', async () => {
    const brief = await new MorningBrief({
      sources: () => ({ chat: async () => Promise.reject(new Error('offline')), notes: async () => ({ isError: true, structuredContent: { results: [{ title: 'x' }] } }) }),
      waiting: () => 0,
      now: () => now,
    }).make();
    expect(brief).toMatchObject({ messages: [], notes: [], chat: false, notebook: false });
    expect(readChatItems({ isError: true, structuredContent: { messages: [{ text: 'x' }] } })).toEqual([]);
    expect(readNoteItems({ content: [{ type: 'text', text: 'not json' }] })).toEqual([]);
  });
});
