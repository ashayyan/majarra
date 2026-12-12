import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FollowUp } from '@majarra/core';
import { FOLLOW_UP_MEMORY, followUpAlert, openFollowUpSeen, startFollowUps } from '../src/follow-ups.js';

const item = (over: Partial<FollowUp> = {}): FollowUp => ({
  kind: 'job_waiting',
  threadId: 't1',
  title: 'Renew the parking permit',
  since: '2026-12-11T09:00:00.000Z',
  key: 'job:j1:2026-12-11T09:00:00.000Z',
  ...over,
});

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('follow-ups (P12-G2)', () => {
  it('words each kind in both languages, with the goal or title and nothing else', () => {
    expect(followUpAlert(item(), 'en')).toEqual({
      title: 'Renew the parking permit',
      body: 'Still waiting on you since yesterday. Open it to answer, or stop the job.',
    });
    expect(followUpAlert(item({ kind: 'chat_stopped', title: 'خطة الرحلة' }), 'ar')).toEqual({
      title: 'خطة الرحلة',
      body: 'توقف آخر رد قبل أن يكتمل. افتح المحادثة لتحاول مرة أخرى.',
    });
  });

  it('remembers raised items across restarts, up to a limit', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'majarra-follow-'));
    dirs.push(dir);
    const seen = openFollowUpSeen(dir);
    seen.add('a');
    expect(openFollowUpSeen(dir).has('a')).toBe(true);
    for (let i = 0; i < FOLLOW_UP_MEMORY; i++) seen.add(`k${i}`);
    const again = openFollowUpSeen(dir);
    expect(again.has('a')).toBe(false);
    expect(again.has(`k${FOLLOW_UP_MEMORY - 1}`)).toBe(true);
    expect(readFileSync(path.join(dir, 'settings.json'), 'utf8')).not.toContain('parking');
  });

  it('tells the desktop and the phone once per item each hour, and keeps going past a failure', () => {
    let tick: (() => void) | undefined;
    let every = 0;
    const shown: string[] = [];
    const phoned: string[] = [];
    let batches = [[item(), item({ kind: 'chat_stopped', title: 'Trip plan', key: 'chat:t2:r1' })], [] as FollowUp[]];
    startFollowUps({
      due: () => batches.shift() ?? [],
      notify: (alert) => {
        if (alert.title === 'Renew the parking permit') throw new Error('no notifications');
        shown.push(alert.title);
      },
      focus: () => undefined,
      locale: () => 'en',
      toPhone: (alert) => phoned.push(alert.title),
      setInterval: (run, ms) => {
        tick = run;
        every = ms;
        return {};
      },
    });
    expect(every).toBe(60 * 60_000);
    tick?.();
    expect(shown).toEqual(['Trip plan']);
    expect(phoned).toEqual(['Renew the parking permit', 'Trip plan']);
    tick?.();
    expect(shown).toEqual(['Trip plan']);
    batches = [];
  });
});
