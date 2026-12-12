/**
 * P12-S6: the event endpoint of the local receiver. The Bearer token, or a service's own signature
 * made with the token, is needed; Slack's URL check is answered; the body becomes quoted text.
 */
import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { eventText, readEvent, SLACK_MAX_AGE_SECONDS, type IncomingEvent } from '../../src/routines/event-receiver.js';
import { startQueueReceiver, WaitInbox, type QueueReceiver } from '../../src/jobs/wait-inbox.js';

const TOKEN = 'a'.repeat(43);
const NOW = 1_797_062_400;
const hex = (data: string): string => createHmac('sha256', TOKEN).update(data).digest('hex');
const read = (path: string, headers: Record<string, string>, body = '{"ok":true}') =>
  readEvent({ path, headers, body: Buffer.from(body), token: TOKEN, nowSeconds: NOW });

describe('readEvent', () => {
  it('takes the Bearer token for any source and gives the body as compact text', () => {
    expect(read('/event/webhook/deploy-done', { authorization: `Bearer ${TOKEN}` }, '{ "a": 1,\n "b": [2] }')).toEqual({
      kind: 'event',
      event: { source: 'webhook', name: 'deploy-done', text: '{"a":1,"b":[2]}' },
    });
    expect(read('/event/webhook/Deploy', { authorization: `Bearer ${TOKEN}` })).toMatchObject({ event: { name: 'deploy' } });
  });

  it('refuses a missing or wrong token, an unknown source and a bad name', () => {
    expect(read('/event/webhook/x', {})).toEqual({ kind: 'refused', status: 401 });
    expect(read('/event/webhook/x', { authorization: `Bearer ${'b'.repeat(43)}` })).toEqual({ kind: 'refused', status: 401 });
    expect(read('/event/jenkins/x', { authorization: `Bearer ${TOKEN}` })).toEqual({ kind: 'refused', status: 404 });
    expect(read('/event/webhook/has space', { authorization: `Bearer ${TOKEN}` })).toEqual({ kind: 'refused', status: 404 });
    expect(read('/event/webhook', { authorization: `Bearer ${TOKEN}` })).toEqual({ kind: 'refused', status: 404 });
    expect(read('/event/webhook/%E0%A4%A', { authorization: `Bearer ${TOKEN}` })).toEqual({ kind: 'refused', status: 400 });
  });

  it('checks GitHub, Sentry, Linear and PagerDuty signatures over the body', () => {
    const body = '{"action":"completed"}';
    expect(read('/event/github/deploy', { 'x-hub-signature-256': `sha256=${hex(body)}` }, body).kind).toBe('event');
    expect(read('/event/github/deploy', { 'x-hub-signature-256': `sha256=${hex('other')}` }, body).kind).toBe('refused');
    expect(read('/event/sentry/issue', { 'sentry-hook-signature': hex(body) }, body).kind).toBe('event');
    expect(read('/event/linear/issue', { 'linear-signature': hex(body) }, body).kind).toBe('event');
    expect(read('/event/pagerduty/incident', { 'x-pagerduty-signature': `v1=old, v1=${hex(body)}` }, body).kind).toBe('event');
    // A plain webhook has no signature of its own: only the Bearer token opens it.
    expect(read('/event/webhook/x', { 'x-hub-signature-256': `sha256=${hex(body)}` }, body).kind).toBe('refused');
  });

  it('checks a Slack signature and its age, and answers its URL check', () => {
    const body = '{"type":"event_callback"}';
    const sign = (ts: number, b: string) => ({ 'x-slack-request-timestamp': String(ts), 'x-slack-signature': `v0=${hex(`v0:${ts}:${b}`)}` });
    expect(read('/event/slack/message', sign(NOW, body), body).kind).toBe('event');
    expect(read('/event/slack/message', sign(NOW - SLACK_MAX_AGE_SECONDS - 1, body), body).kind).toBe('refused');
    const check = '{"type":"url_verification","challenge":"abc123"}';
    expect(read('/event/slack/message', sign(NOW, check), check)).toEqual({ kind: 'challenge', challenge: 'abc123' });
    expect(read('/event/slack/message', {}, check)).toEqual({ kind: 'refused', status: 401 });
  });

  it('keeps text that is not JSON and cuts long text', () => {
    expect(eventText(Buffer.from('plain words'))).toBe('plain words');
    expect(eventText(Buffer.from('y'.repeat(9000)))).toHaveLength(4000);
  });
});

describe('the receiver takes events only when asked to', () => {
  let receiver: QueueReceiver | null = null;
  afterEach(async () => {
    await receiver?.close();
    receiver = null;
  });

  it('answers 202 and hands the event over; without onEvent the path is 404', async () => {
    const got: IncomingEvent[] = [];
    receiver = await startQueueReceiver(new WaitInbox([]), { token: TOKEN, onEvent: (e) => got.push(e) });
    const url = `http://127.0.0.1:${receiver.port}/event/webhook/build-done`;
    const ok = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}` }, body: '{"n":1}' });
    expect(ok.status).toBe(202);
    expect(got).toEqual([{ source: 'webhook', name: 'build-done', text: '{"n":1}' }]);
    const no = await fetch(url, { method: 'POST', body: '{}' });
    expect(no.status).toBe(401);
    const big = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}` }, body: 'z'.repeat(70_000) });
    expect(big.status).toBe(413);
    expect(got).toHaveLength(1);
    await receiver.close();
    receiver = await startQueueReceiver(new WaitInbox([]), { token: TOKEN });
    const off = await fetch(`http://127.0.0.1:${receiver.port}/event/webhook/build-done`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}` } });
    expect(off.status).toBe(404);
  });

  it('echoes a signed Slack URL check', async () => {
    receiver = await startQueueReceiver(new WaitInbox([]), { token: TOKEN, onEvent: () => {}, now: () => NOW * 1000 });
    const body = '{"type":"url_verification","challenge":"xyz"}';
    const res = await fetch(`http://127.0.0.1:${receiver.port}/event/slack/any`, {
      method: 'POST',
      headers: { 'x-slack-request-timestamp': String(NOW), 'x-slack-signature': `v0=${hex(`v0:${NOW}:${body}`)}` },
      body,
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('xyz');
  });
});
