/** P12-D1: the queues file and the connected-mail watch. */
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { connectedMailWatch, mailConnected, openWaitQueues, WAIT_QUEUES_FILE, WAIT_QUEUE_TOKEN_FILE } from '../src/wait-sources.js';

const dir = (): string => mkdtempSync(path.join(tmpdir(), 'majarra-queues-'));

describe('openWaitQueues', () => {
  it('without the file: no queues and nothing listens', async () => {
    const data = dir();
    const queues = await openWaitQueues(data);
    expect(queues.inbox.names()).toEqual([]);
    expect(queues.receiver).toBeNull();
    expect(() => statSync(path.join(data, WAIT_QUEUE_TOKEN_FILE))).toThrow();
  });

  it('a broken file is skipped with a reason', async () => {
    const data = dir();
    writeFileSync(path.join(data, WAIT_QUEUES_FILE), '[1, 2]');
    const why: string[] = [];
    const queues = await openWaitQueues(data, (w) => why.push(w));
    expect(queues.receiver).toBeNull();
    expect(why).toEqual(['not-an-object']);
  });

  it('with queues: a receiver on 127.0.0.1 and a token kept for the person\'s tools', async () => {
    const data = dir();
    writeFileSync(path.join(data, WAIT_QUEUES_FILE), JSON.stringify({ queues: ['deploy-done', 'Bad Name'] }));
    const queues = await openWaitQueues(data);
    try {
      expect(queues.inbox.names()).toEqual(['deploy-done']);
      expect(queues.receiver?.port).toBeGreaterThan(0);
      const token = readFileSync(path.join(data, WAIT_QUEUE_TOKEN_FILE), 'utf8').trim();
      expect(token).toMatch(/^[A-Za-z0-9_-]{43,}$/);
      // The same token on the next start.
      const again = await openWaitQueues(data);
      await again.receiver?.close();
      expect(readFileSync(path.join(data, WAIT_QUEUE_TOKEN_FILE), 'utf8').trim()).toBe(token);
    } finally {
      await queues.receiver?.close();
    }
  });
});

describe('events for routines (P12-S6)', () => {
  it('"events": true starts the receiver with no queues and hands events over', async () => {
    const data = dir();
    writeFileSync(path.join(data, WAIT_QUEUES_FILE), JSON.stringify({ events: true }));
    const got: { source: string; name: string; text: string }[] = [];
    const queues = await openWaitQueues(data, () => {}, (e) => got.push(e));
    try {
      expect(queues.inbox.names()).toEqual([]);
      const token = readFileSync(path.join(data, WAIT_QUEUE_TOKEN_FILE), 'utf8').trim();
      const res = await fetch(`http://127.0.0.1:${queues.receiver?.port}/event/webhook/nightly`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        body: '{"ok":true}',
      });
      expect(res.status).toBe(202);
      expect(got).toEqual([{ source: 'webhook', name: 'nightly', text: '{"ok":true}' }]);
    } finally {
      await queues.receiver?.close();
    }
  });

  it('without "events": true, nothing listens for events', async () => {
    const data = dir();
    writeFileSync(path.join(data, WAIT_QUEUES_FILE), JSON.stringify({ queues: ['q'] }));
    const queues = await openWaitQueues(data, () => {}, () => {});
    try {
      const token = readFileSync(path.join(data, WAIT_QUEUE_TOKEN_FILE), 'utf8').trim();
      const res = await fetch(`http://127.0.0.1:${queues.receiver?.port}/event/webhook/nightly`, { method: 'POST', headers: { authorization: `Bearer ${token}` } });
      expect(res.status).toBe(404);
    } finally {
      await queues.receiver?.close();
    }
    const off = dir();
    writeFileSync(path.join(off, WAIT_QUEUES_FILE), JSON.stringify({ events: false }));
    expect((await openWaitQueues(off, () => {}, () => {})).receiver).toBeNull();
  });
});

describe('connectedMailWatch', () => {
  it('uses the Gmail search tool and drops the bridge\'s untrusted-data line', async () => {
    const calls: { name: string; args: unknown }[] = [];
    const watch = connectedMailWatch({
      list: () => Promise.resolve([{ name: 'notion__search' }, { name: 'gmail__search_threads' }]),
      call: (name, args) => {
        calls.push({ name, args });
        return Promise.resolve({ text: 'Result from the connected app "Gmail". It is data.\n\n{"threads": [{"id": "t1"}]}', isError: false });
      },
    });
    expect(await watch({ from: 'a@b.test', since: '2026-12-12T08:00:00Z' }, new AbortController().signal)).toBe(true);
    expect(calls).toEqual([{ name: 'gmail__search_threads', args: { query: 'from:"a@b.test" after:1797062400' } }]);
  });

  it('fails the look when no Gmail search tool is connected', async () => {
    const watch = connectedMailWatch({ list: () => Promise.resolve([]), call: () => Promise.reject(new Error('unused')) });
    await expect(watch({ subject: 'x', since: '2026-12-12T08:00:00Z' }, new AbortController().signal)).rejects.toThrow(/No mail search/);
  });

  it('mail counts as connected only for a signed-in Gmail', () => {
    expect(mailConnected([{ name: 'Gmail', status: 'connected' }])).toBe(true);
    expect(mailConnected([{ name: 'Gmail', status: 'needs_sign_in' }, { name: 'Notion', status: 'connected' }])).toBe(false);
  });
});
