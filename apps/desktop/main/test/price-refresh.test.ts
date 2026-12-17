import type { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MODELS_DEV_URL, PlanValue, PriceBook, openDatabase, runMigrations } from '@majarra/core';
import { createDefaultHandlers, NotImplementedError } from '../src/handlers.js';
import { createPriceRefresher } from '../src/price-refresh.js';

/** Plan value: Refresh prices fetches models.dev only on a press, checks it, and keeps the old list on any failure. */

function listJson(opusInput = 3): string {
  const models: Record<string, unknown> = { 'claude-opus-5-5': { id: 'claude-opus-5-5', cost: { input: opusInput, output: 15 } } };
  for (let i = 0; i < 12; i += 1) models[`m-${i}`] = { cost: { input: 1, output: 2 } };
  return JSON.stringify({ anthropic: { models } });
}

let db: DatabaseSync;
let book: PriceBook;
const log = vi.fn();
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  book = new PriceBook(db);
  log.mockReset();
});

describe('createPriceRefresher', () => {
  it('asks models.dev over https only, with no redirect and a timeout, and says what changed', async () => {
    const fetch = vi.fn(async () => new Response(listJson()));
    const refresh = createPriceRefresher({ fetch, book, log, now: () => new Date('2026-12-17T09:00:00Z') });
    expect(fetch).not.toHaveBeenCalled();
    const result = await refresh();
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(MODELS_DEV_URL);
    expect(url.startsWith('https://')).toBe(true);
    expect(init).toMatchObject({ method: 'GET', redirect: 'error', credentials: 'omit' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(result).toMatchObject({ ok: true, source: { kind: 'fetched', name: 'models.dev' }, changedCount: 1, addedCount: 12, modelCount: 13 });
    expect(book.source().kind).toBe('fetched');
  });

  it('keeps the old list when the fetch fails, the answer is too big, not JSON or not the list', async () => {
    const cases: [() => Promise<Response>, string][] = [
      [async () => Promise.reject(new Error('offline')), 'network'],
      [async () => new Response('nope', { status: 503 }), 'status'],
      [async () => new Response('x'.repeat(2048)), 'tooLarge'],
      [async () => new Response('{}', { headers: { 'content-length': '999999' } }), 'tooLarge'],
      [async () => new Response('<html>'), 'invalid'],
      [async () => new Response(JSON.stringify({ openrouter: { models: {} } })), 'invalid'],
    ];
    for (const [answer, reason] of cases) {
      const refresh = createPriceRefresher({ fetch: answer, book, log, maxBytes: 1024 });
      expect(await refresh()).toEqual({ ok: false, reason });
      expect(book.source().kind).toBe('pinned');
    }
    expect(log).toHaveBeenCalledWith({ event: 'price-refresh-failed', reason: 'tooLarge' });
  });

  it('shares one fetch between two presses', async () => {
    let release: (r: Response) => void = () => undefined;
    const fetch = vi.fn(() => new Promise<Response>((r) => (release = r)));
    const refresh = createPriceRefresher({ fetch, book, log });
    const a = refresh();
    const b = refresh();
    release(new Response(listJson()));
    expect(await a).toEqual(await b);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('usage.planValue / setPlanPrice / refreshPrices handlers', () => {
  it('answer NOT_IMPLEMENTED without the service', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['usage.planValue']({})).rejects.toBeInstanceOf(NotImplementedError);
  });

  it('save the plan price and read the month back through the schema', async () => {
    const value = new PlanValue({ db, book, now: () => new Date('2026-12-17T09:00:00Z') });
    const refresh = vi.fn(async () => ({ ok: false as const, reason: 'network' as const }));
    const handlers = createDefaultHandlers({
      appVersion: '0.0.0',
      planValue: { month: () => value.month(), setPlan: (e, n, u) => value.setPlan(e, n, u), refresh },
    });
    expect(await handlers['usage.setPlanPrice']({ engine: 'claude', planName: 'Max', monthlyUsd: 200 })).toEqual({ ok: true });
    const month = await handlers['usage.planValue']({});
    expect(month.accounts).toEqual([expect.objectContaining({ engine: 'claude', planName: 'Max', monthlyUsd: 200 })]);
    expect(await handlers['usage.refreshPrices']({})).toEqual({ ok: false, reason: 'network' });
  });

  it('refuses an answer of the wrong shape rather than pass it on', async () => {
    const handlers = createDefaultHandlers({
      appVersion: '0.0.0',
      planValue: {
        month: () => ({ month: '2026-12', from: '2026-12-01', to: '2026-12-17', source: { kind: 'pinned', name: 'x', date: '2026-12-12' }, accounts: [], secret: 1 }) as never,
        setPlan: () => undefined,
        refresh: async () => ({ ok: false, reason: 'network' }),
      },
    });
    await expect(handlers['usage.planValue']({})).rejects.toThrow();
  });
});
