import { MODELS_DEV_URL, PRICE_LIST_MAX_BYTES, parseModelsDev, type PriceBook } from '@majarra/core';
import { PRICE_CHANGES_MAX, type UsageRefreshPricesResponse } from '@majarra/shared';

/**
 * Plan value: Refresh prices. Only when the person presses the button (never in the background),
 * main asks models.dev for its public price list over https, with a timeout and a size cap,
 * checks it, keeps model names and four prices each, and says what changed. The answer is data:
 * nothing in it is run or opened. Any failure keeps the old list. Nothing is logged but a reason.
 */

const TIMEOUT_MS = 20_000;

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export interface PriceRefresherOptions {
  readonly fetch: Fetch;
  readonly book: Pick<PriceBook, 'replace'>;
  readonly now?: () => Date;
  readonly log: (entry: { event: 'price-refresh-failed'; reason: string }) => void;
  /** Tests only: a smaller cap. */
  readonly maxBytes?: number;
}

/** The body as text, refused past `max` bytes, read as it arrives so a huge answer never fills memory. */
async function readCapped(response: Response, max: number): Promise<string | 'tooLarge'> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > max) return 'tooLarge';
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return 'tooLarge';
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function createPriceRefresher(options: PriceRefresherOptions): () => Promise<UsageRefreshPricesResponse> {
  const max = options.maxBytes ?? PRICE_LIST_MAX_BYTES;
  const now = options.now ?? (() => new Date());
  let running: Promise<UsageRefreshPricesResponse> | null = null;
  const fail = (reason: 'network' | 'status' | 'tooLarge' | 'invalid'): UsageRefreshPricesResponse => {
    options.log({ event: 'price-refresh-failed', reason });
    return { ok: false, reason };
  };

  const run = async (): Promise<UsageRefreshPricesResponse> => {
    if (!MODELS_DEV_URL.startsWith('https://')) return fail('network');
    let response: Response;
    try {
      response = await options.fetch(MODELS_DEV_URL, {
        method: 'GET',
        headers: { Accept: 'application/json', 'User-Agent': 'Majarra' },
        redirect: 'error',
        credentials: 'omit',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      return fail('network');
    }
    if (!response.ok) return fail('status');
    let text: string | 'tooLarge';
    try {
      text = await readCapped(response, max);
    } catch {
      return fail('network');
    }
    if (text === 'tooLarge') return fail('tooLarge');
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return fail('invalid');
    }
    const list = parseModelsDev(raw);
    if (!list) return fail('invalid');
    const r = options.book.replace(list, now(), PRICE_CHANGES_MAX);
    return {
      ok: true,
      source: r.source,
      changes: [...r.changes],
      changedCount: r.changedCount,
      addedCount: r.addedCount,
      modelCount: r.modelCount,
    };
  };

  // Two presses share one fetch.
  return () => {
    running ??= run().finally(() => {
      running = null;
    });
    return running;
  };
}
