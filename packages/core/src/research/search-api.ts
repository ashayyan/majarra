import { pageAddress, pageWords, plainLine } from './page-words.js';

/**
 * Web search through the Brave Search API, with the person's own key. The key goes to Brave's
 * address only, in a header, never through a redirect, and is in no result or error. Search
 * results are not stored. Limits and names of the fields are Brave's own (docs/RESEARCH.md).
 */

const ENDPOINT = 'https://api.search.brave.com/res/v1/web/search';
const SEARCH_WAIT_MS = 10_000;
export const SEARCH_QUERY_MAX = 400;
export const SEARCH_COUNT_MAX = 20;
export const SEARCH_AGES = Object.freeze({ day: 'pd', week: 'pw', month: 'pm', year: 'py' } as const);
export type SearchAge = keyof typeof SEARCH_AGES;

export interface SearchHit {
  readonly title: string;
  readonly url: string;
  readonly about: string;
  /** When the page is from, in the words of the search engine. */
  readonly age: string | null;
}
export type SearchProblem = 'refused' | 'limit' | 'slow' | 'offline' | 'bad_answer' | 'cancelled';
export type SearchAnswer = { readonly hits: readonly SearchHit[] } | { readonly problem: SearchProblem };

export interface SearchApiOptions {
  readonly fetch?: (url: string, init: RequestInit) => Promise<Response>;
  readonly timeoutMs?: number;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Brave answers a key it does not know with 422 and this word in the error's code. */
async function namesTheKey(res: Response): Promise<boolean> {
  const body: unknown = await res.json().catch(() => null);
  return isObject(body) && isObject(body['error']) && text(body['error']['code']).includes('TOKEN');
}

export class SearchApi {
  readonly #fetch: (url: string, init: RequestInit) => Promise<Response>;
  readonly #waitMs: number;

  constructor(options: SearchApiOptions = {}) {
    this.#fetch = options.fetch ?? ((url, init) => fetch(url, init));
    this.#waitMs = options.timeoutMs ?? SEARCH_WAIT_MS;
  }

  /** Whether text has the shape of a key, so a sentence copied by mistake is never sent or kept. */
  static isKey(value: string): boolean {
    return /^[A-Za-z0-9_-]{20,100}$/.test(value);
  }

  async search(key: string, query: string, options: { readonly fresh?: SearchAge; readonly count?: number; readonly signal?: AbortSignal } = {}): Promise<SearchAnswer> {
    const url = new URL(ENDPOINT);
    url.searchParams.set('q', query);
    url.searchParams.set('count', String(options.count ?? 10));
    url.searchParams.set('result_filter', 'web');
    url.searchParams.set('text_decorations', 'false');
    if (options.fresh !== undefined) url.searchParams.set('freshness', SEARCH_AGES[options.fresh]);
    const late = AbortSignal.timeout(this.#waitMs);
    try {
      const res = await this.#fetch(url.href, {
        headers: { accept: 'application/json', 'x-subscription-token': key },
        redirect: 'error',
        signal: options.signal ? AbortSignal.any([options.signal, late]) : late,
      });
      if (!res.ok) {
        if (res.status === 401 || res.status === 403 || (res.status === 422 && (await namesTheKey(res)))) return { problem: 'refused' };
        return { problem: res.status === 429 || res.status === 402 ? 'limit' : 'bad_answer' };
      }
      return { hits: hitsOf(await res.json()) };
    } catch (error) {
      if (options.signal?.aborted) return { problem: 'cancelled' };
      if (late.aborted) return { problem: 'slow' };
      return { problem: error instanceof SyntaxError ? 'bad_answer' : 'offline' };
    }
  }

  /** Tries a key with one search, before it is kept. A key at its limit is still the person's key. */
  async check(key: string): Promise<'ok' | 'refused' | 'offline'> {
    const answer = await this.search(key, 'majarra', { count: 1 });
    if ('hits' in answer || answer.problem === 'limit') return 'ok';
    return answer.problem === 'refused' ? 'refused' : 'offline';
  }
}

function hitsOf(body: unknown): SearchHit[] {
  const web = isObject(body) ? body['web'] : undefined;
  const results = isObject(web) ? web['results'] : undefined;
  if (!Array.isArray(results)) return [];
  const words = (v: unknown, max: number): string => plainLine(pageWords(text(v), ENDPOINT).text, max);
  return (results as unknown[]).filter(isObject).flatMap((r) => {
    const url = pageAddress(text(r['url']));
    return url === null ? [] : [{ title: words(r['title'], 200) || url, url, about: words(r['description'], 500), age: text(r['age']) === '' ? null : words(r['age'], 60) }];
  });
}
