import { describe, expect, it } from 'vitest';
import { PhonePushError, newPhoneTopic, sendPhonePush } from '../../src/notify/phone-push.js';

const TARGET = { server: 'https://ntfy.sh', topic: 'majarra-AbCdEfGhIjKlMnOpQrStUv_-' };

interface Seen {
  url: string;
  init: RequestInit;
}

function fakeFetch(answer: () => Promise<Response>): { fetch: typeof fetch; seen: Seen[] } {
  const seen: Seen[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    seen.push({ url: String(url), init: init ?? {} });
    return answer();
  }) as typeof fetch;
  return { fetch: f, seen };
}

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'resolved';
  } catch (error) {
    return error instanceof PhonePushError ? error.code : 'other';
  }
};

describe('phone push over ntfy (P11-B2)', () => {
  it('makes a long random topic each time', () => {
    const a = newPhoneTopic();
    const b = newPhoneTopic();
    expect(a).toMatch(/^majarra-[A-Za-z0-9_-]{24}$/);
    expect(a).not.toBe(b);
    expect(newPhoneTopic((n) => Buffer.alloc(n, 0xff))).toBe('majarra-________________________');
  });

  it('sends one JSON post to the server root with the topic, plain text and no redirects', async () => {
    const { fetch, seen } = fakeFetch(async () => new Response('{"id":"x"}', { status: 200 }));
    await sendPhonePush({ server: 'https://push.example.com/', topic: TARGET.topic }, { title: 'Build the site\nnow', body: 'Waiting on you:\u0007 a sign-in.', urgent: true }, { fetch });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toBe('https://push.example.com/');
    expect(seen[0]?.init.method).toBe('POST');
    expect(seen[0]?.init.redirect).toBe('error');
    expect(JSON.parse(String(seen[0]?.init.body))).toEqual({
      topic: TARGET.topic,
      title: 'Build the site now',
      message: 'Waiting on you: a sign-in.',
      priority: 4,
    });
  });

  it('cuts a long title and body', async () => {
    const { fetch, seen } = fakeFetch(async () => new Response(null, { status: 200 }));
    await sendPhonePush(TARGET, { title: 'ب'.repeat(200), body: 'x'.repeat(1000) }, { fetch });
    const sent = JSON.parse(String(seen[0]?.init.body)) as { title: string; message: string; priority: number };
    expect([...sent.title]).toHaveLength(80);
    expect(sent.title.endsWith('…')).toBe(true);
    expect([...sent.message]).toHaveLength(300);
    expect(sent.priority).toBe(3);
  });

  it('refuses a bad server or topic without sending anything', async () => {
    const { fetch, seen } = fakeFetch(async () => new Response(null, { status: 200 }));
    expect(await codeOf(sendPhonePush({ ...TARGET, server: 'http://ntfy.sh' }, { title: 't', body: 'b' }, { fetch }))).toBe('PHONE_REFUSED');
    expect(await codeOf(sendPhonePush({ ...TARGET, server: 'https://ntfy.sh/other' }, { title: 't', body: 'b' }, { fetch }))).toBe('PHONE_REFUSED');
    expect(await codeOf(sendPhonePush({ ...TARGET, topic: 'guessable' }, { title: 't', body: 'b' }, { fetch }))).toBe('PHONE_REFUSED');
    expect(seen).toHaveLength(0);
  });

  it('names what went wrong: refused, unreachable or too slow', async () => {
    const refused = fakeFetch(async () => new Response('limit', { status: 429 }));
    expect(await codeOf(sendPhonePush(TARGET, { title: 't', body: 'b' }, { fetch: refused.fetch }))).toBe('PHONE_REFUSED');
    const down = fakeFetch(async () => {
      throw new TypeError('fetch failed');
    });
    expect(await codeOf(sendPhonePush(TARGET, { title: 't', body: 'b' }, { fetch: down.fetch }))).toBe('PHONE_UNREACHABLE');
    const slow = ((_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      })) as unknown as typeof fetch;
    expect(await codeOf(sendPhonePush(TARGET, { title: 't', body: 'b' }, { fetch: slow, timeoutMs: 20 }))).toBe('PHONE_TIMEOUT');
  });
});
