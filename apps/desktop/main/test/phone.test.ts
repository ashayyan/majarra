import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { JobView } from '@majarra/shared';
import { createPhone, openPhoneSettings, phoneAlert, type PhoneSender } from '../src/phone.js';
import { createJobAlerter } from '../src/job-alerts.js';

const dirs: string[] = [];
const tempDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'majarra-phone-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

let n = 0;
const topics = () => `majarra-${String(++n).padStart(24, 'A')}`;

function job(over: Partial<JobView> = {}): JobView {
  return {
    id: 'job-1',
    threadId: '00000000-0000-4000-8000-000000000001',
    goal: 'Build the bakery site and buy its domain',
    status: 'blocked',
    block: { kind: 'payment', question: 'Pay $12 for bakery.com?', prepared: 'Cart at the registrar', position: 2 },
    ...over,
  } as JobView;
}

describe('phone settings (P11-B2)', () => {
  it('starts off, on ntfy.sh, with a fresh topic and the goal hidden', () => {
    const settings = openPhoneSettings(tempDir(), topics);
    const s = settings.get();
    expect(s).toMatchObject({ enabled: false, server: 'https://ntfy.sh', showGoal: false });
    expect(s.topic).toMatch(/^majarra-[A-Za-z0-9_-]{24}$/);
  });

  it('keeps the choices and the topic across a restart, and makes a new topic only when asked', () => {
    const dir = tempDir();
    const first = openPhoneSettings(dir, topics);
    const topic = first.get().topic;
    first.set({ enabled: true, server: 'https://push.example.com/', showGoal: true });
    const again = openPhoneSettings(dir, topics).get();
    expect(again).toEqual({ enabled: true, server: 'https://push.example.com', topic, showGoal: true });
    const fresh = openPhoneSettings(dir, topics).set({ enabled: true, server: 'https://ntfy.sh', showGoal: false, newTopic: true });
    expect(fresh.topic).not.toBe(topic);
    expect(JSON.parse(readFileSync(path.join(dir, 'settings.json'), 'utf8')).phone.topic).toBe(fresh.topic);
  });

  it('ignores a broken saved value and keeps the other settings in the file', () => {
    const dir = tempDir();
    writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ locale: 'ar', phone: { enabled: true, server: 'http://evil', topic: 'x', showGoal: true } }));
    const settings = openPhoneSettings(dir, topics);
    expect(settings.get().enabled).toBe(false);
    settings.set({ enabled: true, server: 'https://ntfy.sh', showGoal: false });
    expect(JSON.parse(readFileSync(path.join(dir, 'settings.json'), 'utf8')).locale).toBe('ar');
  });
});

describe('phone pushes (P11-B2)', () => {
  it('says why a job waits, hides the goal unless shown, and never sends the question or what was prepared', () => {
    const hidden = phoneAlert(job(), 'en', false);
    expect(hidden).toEqual({ title: 'Majarra', body: 'Waiting on you: a payment only you can make.', urgent: true });
    expect(phoneAlert(job(), 'en', true)?.title).toBe('Build the bakery site and buy its domain');
    expect(phoneAlert(job(), 'ar', false)?.title).toBe('مجرة');
    const all = JSON.stringify([phoneAlert(job(), 'en', true), phoneAlert(job(), 'ar', true)]);
    expect(all).not.toContain('$12');
    expect(all).not.toContain('registrar');
    expect(phoneAlert(job({ status: 'done', block: null }), 'en', false)).toEqual({
      title: 'Majarra',
      body: 'Done. Every step passed its check.',
      urgent: false,
    });
    expect(phoneAlert(job({ status: 'running', block: null }), 'en', false)).toBeNull();
  });

  it('sends nothing while off, and once per moment when the window is not in front', async () => {
    const send = vi.fn<PhoneSender>(async () => undefined);
    const settings = openPhoneSettings(tempDir(), topics);
    const phone = createPhone({ settings, send, locale: () => 'en' });
    let focused = false;
    const alerter = createJobAlerter({
      notify: () => undefined,
      isFocused: () => focused,
      focus: () => undefined,
      locale: () => 'en',
      toPhone: (j) => phone.alert(j),
    });
    alerter(job());
    expect(send).not.toHaveBeenCalled();

    phone.set({ enabled: true, server: 'https://ntfy.sh', showGoal: false });
    alerter(job({ id: 'job-2' }));
    alerter(job({ id: 'job-2' }));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]).toEqual({ server: 'https://ntfy.sh', topic: settings.get().topic });

    focused = true;
    alerter(job({ id: 'job-3' }));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('pushes a follow-up only while on, with its title hidden unless shown (P12-G2)', () => {
    const send = vi.fn<PhoneSender>(async () => undefined);
    const phone = createPhone({ settings: openPhoneSettings(tempDir(), topics), send, locale: () => 'en' });
    const alert = { title: 'Renew the parking permit', body: 'Still waiting on you since yesterday.' };
    phone.notice(alert);
    expect(send).not.toHaveBeenCalled();
    phone.set({ enabled: true, server: 'https://ntfy.sh', showGoal: false });
    phone.notice(alert);
    expect(send.mock.calls[0]?.[1]).toEqual({ title: 'Majarra', body: alert.body });
    phone.set({ enabled: true, server: 'https://ntfy.sh', showGoal: true });
    phone.notice(alert);
    expect(send.mock.calls[1]?.[1]).toEqual(alert);
  });

  it('reports a failed push by code only, and a failed test push as an error with that code', async () => {
    const failures: string[] = [];
    const send = vi.fn<PhoneSender>(async () => {
      throw Object.assign(new Error('secret words'), { code: 'PHONE_REFUSED' });
    });
    const settings = openPhoneSettings(tempDir(), topics);
    settings.set({ enabled: true, server: 'https://ntfy.sh', showGoal: false });
    const phone = createPhone({ settings, send, locale: () => 'ar', onFailure: (code) => failures.push(code) });
    expect(() => phone.alert(job())).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
    expect(failures).toEqual(['PHONE_REFUSED']);
    await expect(phone.test()).rejects.toMatchObject({ code: 'PHONE_REFUSED' });
    expect(send.mock.calls.at(-1)?.[1].title).toBe('مجرة');
  });
});
