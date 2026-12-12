import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Brief } from '@majarra/core';
import { createDefaultHandlers, NotImplementedError } from '../src/handlers.js';
import { createIpcDispatcher } from '../src/ipc-router.js';
import { briefAlert, openBriefSettings, startBrief } from '../src/brief.js';

/** P12-G4: the morning brief, once a day at a set time, counts only in the notification. */
const BRIEF: Brief = {
  day: '2026-12-12',
  madeAt: '2026-12-12T05:00:00.000Z',
  meetings: [{ title: 'Weekly sync', at: '2026-12-12T07:00:00.000Z' }],
  deadlines: ['Report due by Thursday'],
  waiting: 2,
  messages: [{ where: 'launch', text: 'Can you sign off the press note today?' }],
  notes: ['Launch sync notes'],
  first: [
    { kind: 'waiting', title: null, at: null },
    { kind: 'meeting', title: 'Weekly sync', at: '2026-12-12T07:00:00.000Z' },
    { kind: 'deadline', title: 'Report due by Thursday', at: null },
  ],
  calendar: true,
  mail: true,
  chat: true,
  notebook: true,
};

let dirs: string[] = [];
const tmp = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'brief-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});

describe('brief settings (P12-G4)', () => {
  it('start off at 08:00 and keep the time, the switch and the last day', () => {
    const dir = tmp();
    const settings = openBriefSettings(dir);
    expect(settings.get()).toEqual({ enabled: false, time: '08:00' });
    settings.set({ enabled: true, time: '07:30' });
    settings.made('2026-12-12');
    const again = openBriefSettings(dir);
    expect(again.get()).toEqual({ enabled: true, time: '07:30' });
    expect(again.lastDay()).toBe('2026-12-12');
    expect(again.set({ enabled: true, time: '25:00' }).time).toBe('07:30');
    expect(JSON.parse(readFileSync(path.join(dir, 'settings.json'), 'utf8')).morningBrief).toEqual({ enabled: true, time: '07:30', lastDay: '2026-12-12' });
  });
});

describe('the brief loop (P12-G4)', () => {
  const loop = (now: Date, enabled = true) => {
    const settings = openBriefSettings(tmp());
    settings.set({ enabled, time: '08:00' });
    const make = vi.fn(async () => BRIEF);
    const notify = vi.fn();
    const toPhone = vi.fn();
    const brief = startBrief({ brief: { make }, settings, notify, toPhone, focus: () => {}, locale: () => 'en', now: () => now, setInterval: () => ({}) });
    return { brief, make, notify, toPhone, settings };
  };

  it('makes and tells the brief once a day after the set time', async () => {
    const { brief, make, notify, toPhone } = loop(new Date(2026, 11, 12, 8, 30));
    await brief.look();
    await brief.look();
    expect(make).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]?.[0]).toEqual({ title: 'Your morning brief', body: 'Meetings today: 1. Mail with a deadline: 1. Jobs waiting on you: 2.' });
    expect(toPhone).toHaveBeenCalledWith(notify.mock.calls[0]?.[0]);
    expect(brief.today()).toEqual(BRIEF);
  });

  it('does nothing before the time or when off', async () => {
    const early = loop(new Date(2026, 11, 12, 7, 0));
    await early.brief.look();
    expect(early.make).not.toHaveBeenCalled();
    const off = loop(new Date(2026, 11, 12, 9, 0), false);
    await off.brief.look();
    expect(off.make).not.toHaveBeenCalled();
  });

  it('a brief made now is not told again today', async () => {
    const { brief, notify } = loop(new Date(2026, 11, 12, 9, 0));
    await brief.makeNow();
    await brief.look();
    expect(notify).not.toHaveBeenCalled();
  });

  it('the notification has counts only, never a title, in both languages', () => {
    const en = briefAlert(BRIEF, 'en');
    const ar = briefAlert(BRIEF, 'ar');
    for (const alert of [en, ar]) {
      expect(JSON.stringify(alert)).not.toContain('Weekly sync');
      expect(JSON.stringify(alert)).not.toContain('Report due');
    }
    expect(ar.body).toBe('اجتماعات اليوم: 1. بريد بموعد نهائي: 1. مهام تنتظرك: 2.');
  });
});

describe('brief.* handlers (P12-G4)', () => {
  it('are not implemented without a brief', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['brief.get']({})).rejects.toBeInstanceOf(NotImplementedError);
  });

  it('read and set the settings, make one now, and refuse a bad time', async () => {
    const settings = openBriefSettings(tmp());
    let today: Brief | null = null;
    const handlers = createDefaultHandlers({
      appVersion: '0.0.0',
      brief: {
        settings,
        today: () => today,
        makeNow: async () => {
          today = BRIEF;
          return BRIEF;
        },
      },
    });
    await expect(handlers['brief.get']({})).resolves.toEqual({ settings: { enabled: false, time: '08:00' }, today: null });
    await expect(handlers['brief.set']({ enabled: true, time: '06:45' })).resolves.toEqual({ settings: { enabled: true, time: '06:45' } });
    await expect(handlers['brief.now']({})).resolves.toEqual({ today: BRIEF });
    await expect(handlers['brief.get']({})).resolves.toMatchObject({ today: BRIEF });
    const dispatch = createIpcDispatcher(handlers);
    await expect(dispatch('brief.set', { enabled: true, time: '6:45' })).resolves.toMatchObject({ ok: false });
    await expect(dispatch('brief.set', { enabled: true, time: '06:45', prompt: 'x' })).resolves.toMatchObject({ ok: false });
  });
});
