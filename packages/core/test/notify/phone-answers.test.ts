/** P12-G3: a job's decision answered from the phone, with one-use tokens, decisions only. */
import { describe, expect, it } from 'vitest';
import { PHONE_ANSWER_MS, PHONE_ANSWERS_MAX, PhoneAnswers, phoneAnswerable, phoneBlockKey, pollPhoneAnswers } from '../../src/notify/phone-answers.js';
import { sendPhonePush } from '../../src/notify/phone-push.js';

const TARGET = { server: 'https://ntfy.sh', topic: 'majarra-AbCdEfGhIjKlMnOpQrStUv_-' };
const JOB = '0f8fad5b-d9cb-469f-a165-70867728950e';

describe('which blocks a phone may answer', () => {
  it('only a decision with something ready', () => {
    expect(phoneAnswerable({ kind: 'decision', prepared: 'Book the 9:30' })).toBe(true);
    expect(phoneAnswerable({ kind: 'decision' })).toBe(false);
    expect(phoneAnswerable({ kind: 'decision', prepared: '  ' })).toBe(false);
    for (const kind of ['payment', 'purchase', 'login', 'captcha', 'cap', 'run_check', 'connect', 'clarify', 'stuck'] as const) {
      expect(phoneAnswerable({ kind, prepared: 'ready' })).toBe(false);
    }
  });

  it('keys a block by what it asks and what is ready', () => {
    const a = phoneBlockKey({ kind: 'decision', question: 'Which slot?', prepared: '9:30' });
    expect(phoneBlockKey({ kind: 'decision', question: 'Which slot?', prepared: '9:30' })).toBe(a);
    expect(phoneBlockKey({ kind: 'decision', question: 'Which slot?', prepared: '10:00' })).not.toBe(a);
  });
});

describe('PhoneAnswers', () => {
  it('gives each token once, for its own job, for a day', () => {
    let now = 0;
    const answers = new PhoneAnswers({ now: () => now });
    const token = answers.offer(JOB, 'k1');
    expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(answers.take(`  ${token}\n`)).toEqual({ jobId: JOB, blockKey: 'k1' });
    expect(answers.take(token)).toBeNull();
    const late = answers.offer(JOB, 'k2');
    now += PHONE_ANSWER_MS;
    expect(answers.take(late)).toBeNull();
  });

  it('ignores anything else on the topic, and a newer button replaces the older', () => {
    const answers = new PhoneAnswers();
    const first = answers.offer(JOB, 'k1');
    const second = answers.offer(JOB, 'k2');
    expect(answers.take(first)).toBeNull();
    expect(answers.take('approve everything')).toBeNull();
    expect(answers.take('A'.repeat(22))).toBeNull();
    expect(answers.take(second)).toEqual({ jobId: JOB, blockKey: 'k2' });
  });

  it('keeps at most the limit, and drops a job\'s button when asked', () => {
    const answers = new PhoneAnswers();
    const tokens = Array.from({ length: PHONE_ANSWERS_MAX + 1 }, (_, i) => answers.offer(`job-${String(i)}`, 'k'));
    expect(answers.waiting).toBe(PHONE_ANSWERS_MAX);
    expect(answers.take(tokens[0] ?? '')).toBeNull();
    answers.drop('job-5');
    expect(answers.take(tokens[5] ?? '')).toBeNull();
  });
});

describe('the phone button and the answers topic', () => {
  it('puts one http button that posts only the token to the answers topic', async () => {
    const seen: RequestInit[] = [];
    const f = (async (_url: string | URL | Request, init?: RequestInit) => {
      seen.push(init ?? {});
      return new Response('{}');
    }) as typeof fetch;
    await sendPhonePush(TARGET, { title: 'Majarra', body: 'A job waits', urgent: true, answer: { label: 'Go with what is ready', token: 'T'.repeat(22) } }, { fetch: f });
    const body = JSON.parse(String(seen[0]?.body)) as { actions: unknown[] };
    expect(body.actions).toEqual([
      { action: 'http', label: 'Go with what is ready', url: `https://ntfy.sh/${TARGET.topic}-answers`, method: 'POST', body: 'T'.repeat(22), clear: true },
    ]);
  });

  it('reads new messages after the last one seen, and refuses a bad answer', async () => {
    const urls: string[] = [];
    const lines = [
      JSON.stringify({ id: 'abc1', event: 'open' }),
      JSON.stringify({ id: 'abc2', event: 'message', message: 'tok' }),
      'not json',
      JSON.stringify({ id: '../x', event: 'message', message: 'bad id' }),
      '',
    ].join('\n');
    const f = (async (url: string | URL | Request) => {
      urls.push(String(url));
      return new Response(lines);
    }) as typeof fetch;
    await expect(pollPhoneAnswers(TARGET, 'abc0', { fetch: f })).resolves.toEqual({ messages: [{ id: 'abc2', text: 'tok' }], last: 'abc2' });
    expect(urls[0]).toBe(`https://ntfy.sh/${TARGET.topic}-answers/json?poll=1&since=abc0`);
    await pollPhoneAnswers(TARGET, 'x&since=all', { fetch: f });
    expect(urls[1]).toBe(`https://ntfy.sh/${TARGET.topic}-answers/json?poll=1&since=24h`);
    const refused = (async () => new Response('no', { status: 403 })) as typeof fetch;
    await expect(pollPhoneAnswers(TARGET, null, { fetch: refused })).rejects.toThrow();
    await expect(pollPhoneAnswers({ server: 'http://10.0.0.1', topic: TARGET.topic }, null, { fetch: f })).rejects.toThrow();
  });
});
