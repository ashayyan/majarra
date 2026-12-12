import { describe, expect, it, vi } from 'vitest';
import { Foresight, MemoryOfferSeen, OFFER_MAIL_QUERY, offerTitle, readCalendarItems, readMailItems, type OfferSources } from '../../src/index.js';

/** P12-G1: notice what is coming and offer to take it; offers only, never acts. */
const NOW = Date.parse('2026-12-12T07:00:00.000Z');
const HOUR = 60 * 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

const calendarAnswer = {
  structuredContent: {
    items: [
      { id: 'ev1', summary: 'Weekly marketing sync', start: { dateTime: iso(NOW + 2 * HOUR) } },
      { id: 'ev2', summary: 'Board review', start: { dateTime: iso(NOW + 30 * HOUR) } },
      { id: 'ev3', summary: 'Cancelled call', status: 'cancelled', start: { dateTime: iso(NOW + HOUR) } },
      { id: 'ev4', summary: 'Earlier today', start: { dateTime: iso(NOW - HOUR) } },
      { id: 'ev5', summary: '   ', start: { dateTime: iso(NOW + HOUR) } },
      { id: 'ev6', summary: 'Dentist', start: { date: '2026-12-13' } },
    ],
  },
};
const mailAnswer = {
  content: [
    {
      type: 'text',
      text: JSON.stringify({
        threads: [
          { id: 't1', subject: 'Grant report due by Thursday', snippet: 'secret words' },
          { threadId: 't2', messages: [{ subject: 'RSVP: launch dinner' }] },
          { id: 't3' },
        ],
      }),
    },
  ],
};

describe('reading the sources (P12-G1)', () => {
  it('reads events: id, title and start; cancelled and nameless ones left out', () => {
    expect(readCalendarItems(calendarAnswer).map((e) => e.id)).toEqual(['ev1', 'ev2', 'ev4', 'ev6']);
    expect(readCalendarItems({ content: [{ type: 'text', text: JSON.stringify([{ id: 'x', title: 'From text', startTime: iso(NOW) }]) }] })).toEqual([
      { id: 'x', title: 'From text', start: NOW },
    ]);
    expect(readCalendarItems({ isError: true, structuredContent: calendarAnswer.structuredContent })).toEqual([]);
    expect(readCalendarItems({ content: [{ type: 'text', text: 'You have 2 events' }] })).toEqual([]);
  });

  it('reads mail as id and subject only, never the words', () => {
    const items = readMailItems(mailAnswer);
    expect(items).toEqual([
      { id: 't1', subject: 'Grant report due by Thursday' },
      { id: 't2', subject: 'RSVP: launch dinner' },
    ]);
    expect(JSON.stringify(items)).not.toContain('secret');
  });

  it('cleans titles: one line, no direction tricks, cut to the limit', () => {
    expect(offerTitle('Line one\nline‮ two\u0007')).toBe('Line one line two');
    expect(offerTitle('x'.repeat(200))).toHaveLength(120);
  });
});

describe('Foresight (P12-G1)', () => {
  const mail = vi.fn(async () => mailAnswer);
  const sources: OfferSources = {
    calendar: vi.fn(async () => calendarAnswer),
    mail,
  };
  const make = (over: Partial<OfferSources> = sources, now = () => NOW) => {
    const seen = new MemoryOfferSeen();
    return { seen, foresight: new Foresight({ sources: () => over, seen, now }) };
  };

  it('offers meetings in the next day and mail that names a deadline, soonest first', async () => {
    const { foresight } = make();
    const added = await foresight.look();
    expect(added.map((o) => o.title)).toEqual(['Weekly marketing sync', 'Dentist', 'Grant report due by Thursday', 'RSVP: launch dinner']);
    expect(foresight.list().map((o) => [o.source, o.title])).toEqual([
      ['calendar', 'Weekly marketing sync'],
      ['calendar', 'Dentist'],
      ['mail', 'Grant report due by Thursday'],
      ['mail', 'RSVP: launch dinner'],
    ]);
    expect(sources.calendar).toHaveBeenCalledWith(iso(NOW), iso(NOW + 24 * HOUR), expect.any(AbortSignal));
    expect(sources.mail).toHaveBeenCalledWith(OFFER_MAIL_QUERY, expect.any(AbortSignal));
    // A second look adds nothing new.
    await expect(foresight.look()).resolves.toEqual([]);
  });

  it('never offers again what was taken or set aside', async () => {
    const { foresight, seen } = make();
    await foresight.look();
    const sync = foresight.list().find((o) => o.title === 'Weekly marketing sync');
    expect(foresight.close(sync?.key ?? '')).toBe(true);
    expect(foresight.close(sync?.key ?? '')).toBe(false);
    expect(seen.has(sync?.key ?? '')).toBe(true);
    await foresight.look();
    expect(foresight.list().some((o) => o.title === 'Weekly marketing sync')).toBe(false);
  });

  it('drops a meeting once it has started, and a moved meeting is a new offer', async () => {
    let now = NOW;
    const { foresight } = make(sources, () => now);
    await foresight.look();
    now = NOW + 3 * HOUR;
    expect(foresight.list().some((o) => o.title === 'Weekly marketing sync')).toBe(false);
    const moved = { structuredContent: { items: [{ id: 'ev1', summary: 'Weekly marketing sync', start: { dateTime: iso(NOW + 5 * HOUR) } }] } };
    const again = make({ calendar: async () => moved }, () => now);
    await again.foresight.look();
    expect(again.foresight.list()[0]?.key).toBe(`calendar:ev1@${iso(NOW + 5 * HOUR)}`);
  });

  it('a failing or missing source is skipped; the other still offers', async () => {
    const { foresight } = make({ calendar: async () => Promise.reject(new Error('offline')), mail });
    await foresight.look();
    expect(foresight.list().map((o) => o.source)).toEqual(['mail', 'mail']);
    await expect(make({}).foresight.look()).resolves.toEqual([]);
  });

  it('keeps at most ten open', async () => {
    const many = { structuredContent: { items: Array.from({ length: 15 }, (_, i) => ({ id: `e${i}`, summary: `Meeting ${i}`, start: { dateTime: iso(NOW + (i + 1) * 60_000) } })) } };
    const { foresight } = make({ calendar: async () => many });
    await foresight.look();
    expect(foresight.list()).toHaveLength(10);
  });
});
