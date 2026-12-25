import type { PICTURE_PROVIDERS } from '@majarra/shared';
import { providerPreset } from '../engines/api/providers.js';

/**
 * Makes one picture with the person's own OpenAI or xAI key. The key goes to that vendor's own
 * address only, in a header, never through a redirect, and is in no result or error.
 */

export type PictureProvider = (typeof PICTURE_PROVIDERS)[number];
export type PictureShape = 'square' | 'wide' | 'tall';
export const PICTURE_SHAPES = ['square', 'wide', 'tall'] as const satisfies readonly PictureShape[];

/** US dollars: for a million tokens of each kind, or for one picture. */
type PicturePrice = { readonly words: number; readonly picture: number; readonly made: number } | { readonly each: number };

/**
 * The models offered in Settings, each vendor's newest first. A list price is an estimate, never
 * the person's bill. Sources of the check: the vendors' own npm and PyPI packages (openai 7.82.1,
 * xai-sdk 1.21.0) for how to ask, `@ai-sdk/xai` 5.0.70 for xAI's web addresses, and LiteLLM's
 * price list, which names the pages below, for the prices.
 */
export const PICTURE_MODELS: Readonly<Record<PictureProvider, { readonly page: string; readonly checkedOn: string; readonly models: readonly { readonly id: string; readonly price: PicturePrice }[] }>> = Object.freeze({
  openai: {
    page: 'https://developers.openai.com/api/docs/pricing',
    checkedOn: '2026-12-24',
    models: [
      { id: 'gpt-image-2.6-flare', price: { words: 5, picture: 8, made: 30 } },
      { id: 'gpt-image-2.6-sunburst', price: { words: 5, picture: 8, made: 30 } },
    ],
  },
  xai: {
    page: 'https://docs.x.ai/docs/models',
    checkedOn: '2026-12-24',
    models: [
      { id: 'grok-imagine-image-2.0', price: { each: 0.04 } },
      { id: 'grok-imagine-image', price: { each: 0.02 } },
    ],
  },
});

/** One picture can take a minute or two. */
const MAKE_WAIT_MS = 180_000;
const ANSWER_BYTES_MAX = 40_000_000;
/** xAI reports a request's cost in ticks of a ten-billionth of a dollar. */
const TICKS_PER_USD = 1e10;
const OPENAI_SIZES: Readonly<Record<PictureShape, string>> = { square: '1024x1024', wide: '1536x1024', tall: '1024x1536' };
const XAI_SHAPES: Readonly<Record<PictureShape, string>> = { square: '1:1', wide: '3:2', tall: '2:3' };

export interface PictureChoice {
  readonly provider: PictureProvider;
  readonly model: string;
  readonly key: string;
}
export interface PictureRequest extends PictureChoice {
  readonly prompt: string;
  readonly shape?: PictureShape;
  /** The picture to change; absent to make a new one. */
  readonly from?: { readonly bytes: Uint8Array; readonly mimeType: string };
}
export type PictureProblem = 'key' | 'model' | 'limit' | 'rules' | 'slow' | 'offline' | 'bad_answer' | 'cancelled';
export interface PictureMade {
  readonly bytes: Buffer;
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** An estimate at list price or the vendor's own figure; null when neither is known. */
  readonly costUsd: number | null;
}
export type PictureAnswer = PictureMade | { readonly problem: PictureProblem } | { readonly refused: string };

export interface PictureApiOptions {
  readonly fetch?: (url: string, init: RequestInit) => Promise<Response>;
  readonly timeoutMs?: number;
}

const field = (v: unknown, key: string): unknown => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>)[key] : undefined);
const count = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null);

function costOf(request: PictureRequest, usage: unknown): number | null {
  const ticks = count(field(usage, 'cost_in_usd_ticks'));
  if (ticks !== null) return ticks / TICKS_PER_USD;
  const price = PICTURE_MODELS[request.provider].models.find((m) => m.id === request.model)?.price;
  if (price === undefined) return null;
  if ('each' in price) return price.each;
  const input = field(usage, 'input_tokens_details');
  const [words, picture, made] = [count(field(input, 'text_tokens')), count(field(input, 'image_tokens')), count(field(usage, 'output_tokens'))];
  if (words === null || picture === null || made === null) return null;
  // Whole nano-dollars, like the ledger's own sums.
  return Math.round((words * price.words + picture * price.picture + made * price.made) * 1e3) / 1e9;
}

async function bodyOf(res: Response): Promise<unknown> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of res.body ?? []) {
    size += part.length;
    if (size > ANSWER_BYTES_MAX) throw new SyntaxError('too long');
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8')) as unknown;
}

export class PictureApi {
  readonly #fetch: (url: string, init: RequestInit) => Promise<Response>;
  readonly #waitMs: number;

  constructor(options: PictureApiOptions = {}) {
    this.#fetch = options.fetch ?? ((url, init) => fetch(url, init));
    this.#waitMs = options.timeoutMs ?? MAKE_WAIT_MS;
  }

  async make(request: PictureRequest, signal: AbortSignal): Promise<PictureAnswer> {
    const { provider, key, from, shape } = request;
    const source = from && `data:${from.mimeType};base64,${Buffer.from(from.bytes).toString('base64')}`;
    const own =
      provider === 'openai'
        ? { ...(shape && { size: OPENAI_SIZES[shape] }), ...(source && { images: [{ image_url: source }] }) }
        : { response_format: 'b64_json', resolution: '1k', ...(shape && { aspect_ratio: XAI_SHAPES[shape] }), ...(source && { image: { type: 'image_url', url: source } }) };
    const late = AbortSignal.timeout(this.#waitMs);
    try {
      const res = await this.#fetch(`${providerPreset(provider)?.baseUrl ?? ''}/images/${from ? 'edits' : 'generations'}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ model: request.model, prompt: request.prompt, n: 1, ...own }),
        redirect: 'error',
        signal: AbortSignal.any([signal, late]),
      });
      if (res.status === 401 || res.status === 403) return { problem: 'key' };
      if (res.status === 404) return { problem: 'model' };
      if (res.status === 429 || res.status === 402) return { problem: 'limit' };
      if (res.status >= 500) return { problem: 'bad_answer' };
      const body = await bodyOf(res);
      if (!res.ok) {
        const error = field(body, 'error');
        const said = typeof error === 'string' ? error : field(error, 'message');
        return typeof said === 'string' && said.trim() !== '' ? { refused: said.replaceAll(key, '[key]') } : { problem: 'bad_answer' };
      }
      const list = field(body, 'data');
      const first: unknown = Array.isArray(list) ? list[0] : undefined;
      if (field(first, 'respect_moderation') === false) return { problem: 'rules' };
      const picture = field(first, 'b64_json');
      if (typeof picture !== 'string') return { problem: 'bad_answer' };
      const usage = field(body, 'usage');
      return {
        bytes: Buffer.from(picture, 'base64'),
        inputTokens: count(field(usage, 'input_tokens')) ?? 0,
        outputTokens: count(field(usage, 'output_tokens')) ?? 0,
        costUsd: costOf(request, usage),
      };
    } catch (error) {
      if (signal.aborted) return { problem: 'cancelled' };
      if (late.aborted) return { problem: 'slow' };
      return { problem: error instanceof SyntaxError ? 'bad_answer' : 'offline' };
    }
  }
}
