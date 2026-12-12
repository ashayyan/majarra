import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { VoiceDownloadFailed, VoiceModelStore } from '../../src/voice/model-store.js';
import { downloadBytes, isPinned, isVoiceDownloadHost, VOICE_MODELS, type VoiceModel } from '../../src/voice/models.js';

const ENC = Buffer.from('encoder-bytes-'.repeat(50));
const DEC = Buffer.from('decoder-bytes');
const TOK = Buffer.from('a 1\nb 2\n');
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const URLS = {
  enc: 'https://huggingface.co/x/resolve/main/enc.onnx',
  dec: 'https://huggingface.co/x/resolve/main/dec.onnx',
  tok: 'https://huggingface.co/x/resolve/main/tokens.txt',
};

function pinned(overrides: Partial<Record<'enc' | 'dec' | 'tok', { bytes?: number; sha256?: string; url?: string }>> = {}): VoiceModel {
  const f = (role: 'encoder' | 'decoder' | 'tokens', key: 'enc' | 'dec' | 'tok', name: string, body: Buffer) => ({
    role,
    name,
    url: overrides[key]?.url ?? URLS[key],
    bytes: overrides[key]?.bytes ?? body.length,
    sha256: overrides[key]?.sha256 ?? sha(body),
  });
  return {
    id: 'whisper-small',
    kind: 'whisper',
    approxBytes: 1,
    needsLanguage: false,
    licence: 'test',
    files: [f('encoder', 'enc', 'enc.onnx', ENC), f('decoder', 'dec', 'dec.onnx', DEC), f('tokens', 'tok', 'tokens.txt', TOK)],
  };
}

function body(b: Buffer, chunk = 64): ReadableStream<Uint8Array> {
  let at = 0;
  return new ReadableStream({
    pull(controller) {
      if (at >= b.length) return controller.close();
      controller.enqueue(new Uint8Array(b.subarray(at, at + chunk)));
      at += chunk;
    },
  });
}

type Route = (url: string, init: RequestInit | undefined) => Response | Promise<Response>;
function fakeFetch(route: Route) {
  const calls: { url: string; redirect: RequestInit['redirect'] }[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, redirect: init?.redirect });
    return route(url, init);
  }) as typeof fetch;
  return { fn, calls };
}

const files: Record<string, Buffer> = { [URLS.enc]: ENC, [URLS.dec]: DEC, [URLS.tok]: TOK };
const serve: Route = (url) => {
  const b = files[url];
  return b ? new Response(body(b), { status: 200, headers: { 'content-length': String(b.length) } }) : new Response(null, { status: 404 });
};

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('missing test value');
  return value;
}

let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'majarra-voice-'));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

async function failure(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (error) {
    expect(error).toBeInstanceOf(VoiceDownloadFailed);
    return (error as VoiceDownloadFailed).reason;
  }
  throw new Error('expected a failure');
}

describe('voice models', () => {
  it('ships every model unpinned until its files are checked in, so the mic stays hidden', () => {
    for (const m of VOICE_MODELS) {
      expect(isPinned(m)).toBe(false);
      expect(downloadBytes(m)).toBe(m.approxBytes);
      for (const f of m.files) expect(new URL(f.url).hostname).toBe('huggingface.co');
    }
  });

  it('allows only Hugging Face hosts for downloads', () => {
    expect(isVoiceDownloadHost('huggingface.co')).toBe(true);
    expect(isVoiceDownloadHost('cas-bridge.xethub.hf.co')).toBe(true);
    expect(isVoiceDownloadHost('cdn-lfs.huggingface.co')).toBe(true);
    expect(isVoiceDownloadHost('evilhuggingface.co')).toBe(false);
    expect(isVoiceDownloadHost('huggingface.co.example.com')).toBe(false);
    expect(isVoiceDownloadHost('github.com')).toBe(false);
  });

  it('counts the exact size once pinned', () => {
    expect(downloadBytes(pinned())).toBe(ENC.length + DEC.length + TOK.length);
  });
});

describe('VoiceModelStore', () => {
  it('downloads, checks every file and installs the model', async () => {
    const { fn, calls } = fakeFetch(serve);
    const store = new VoiceModelStore({ root, fetch: fn });
    const seen: number[] = [];
    await store.download(pinned(), new AbortController().signal, (p) => seen.push(p.receivedBytes));
    expect(await store.installed(pinned())).toBe(true);
    expect(readdirSync(store.dir(pinned())).sort()).toEqual(['dec.onnx', 'enc.onnx', 'tokens.txt', 'verified.json']);
    expect(seen.at(-1)).toBe(ENC.length + DEC.length + TOK.length);
    expect(calls.every((c) => c.redirect === 'manual')).toBe(true);
    // No leftover temporary folder.
    expect(readdirSync(root)).toEqual(['whisper-small']);
  });

  it('refuses a model that is not pinned without touching the network', async () => {
    const { fn, calls } = fakeFetch(serve);
    const store = new VoiceModelStore({ root, fetch: fn });
    expect(await failure(store.download(must(VOICE_MODELS[0]), new AbortController().signal, () => undefined))).toBe('unavailable');
    expect(calls).toEqual([]);
    expect(await store.installed(must(VOICE_MODELS[0]))).toBe(false);
  });

  it('throws the file away when its hash does not match', async () => {
    const { fn } = fakeFetch(serve);
    const store = new VoiceModelStore({ root, fetch: fn });
    const model = pinned({ dec: { sha256: sha(Buffer.from('other')) } });
    expect(await failure(store.download(model, new AbortController().signal, () => undefined))).toBe('checksum');
    expect(await store.installed(model)).toBe(false);
    expect(readdirSync(root)).toEqual([]);
  });

  it('stops reading once a file is larger than pinned', async () => {
    const big = Buffer.concat([ENC, Buffer.alloc(10_000)]);
    const { fn } = fakeFetch((url) => (url === URLS.enc ? new Response(body(big)) : serve(url, undefined)));
    const store = new VoiceModelStore({ root, fetch: fn });
    expect(await failure(store.download(pinned(), new AbortController().signal, () => undefined))).toBe('checksum');
    expect(readdirSync(root)).toEqual([]);
  });

  it('refuses a declared length that differs from the pin before reading', async () => {
    const { fn } = fakeFetch((url) =>
      url === URLS.enc ? new Response(body(ENC), { headers: { 'content-length': '5' } }) : serve(url, undefined),
    );
    const store = new VoiceModelStore({ root, fetch: fn });
    expect(await failure(store.download(pinned(), new AbortController().signal, () => undefined))).toBe('checksum');
  });

  it('follows a redirect to Hugging Face storage but never to another host', async () => {
    const storage = 'https://cas-bridge.xethub.hf.co/blob/enc';
    const good = fakeFetch((url) =>
      url === URLS.enc
        ? new Response(null, { status: 302, headers: { location: storage } })
        : url === storage
          ? new Response(body(ENC))
          : serve(url, undefined),
    );
    await new VoiceModelStore({ root, fetch: good.fn }).download(pinned(), new AbortController().signal, () => undefined);
    expect(good.calls.map((c) => c.url)).toContain(storage);

    rmSync(path.join(root, 'whisper-small'), { recursive: true });
    const bad = fakeFetch((url) =>
      url === URLS.enc ? new Response(null, { status: 302, headers: { location: 'https://example.com/enc' } }) : serve(url, undefined),
    );
    expect(await failure(new VoiceModelStore({ root, fetch: bad.fn }).download(pinned(), new AbortController().signal, () => undefined))).toBe('network');
    expect(bad.calls.map((c) => c.url)).not.toContain('https://example.com/enc');
  });

  it('refuses plain http, a port and a redirect loop', async () => {
    const http = pinned({ enc: { url: 'http://huggingface.co/x/enc.onnx' } });
    const none = fakeFetch(serve);
    expect(await failure(new VoiceModelStore({ root, fetch: none.fn }).download(http, new AbortController().signal, () => undefined))).toBe('network');
    expect(none.calls).toEqual([]);

    const port = pinned({ enc: { url: 'https://huggingface.co:8443/x/enc.onnx' } });
    expect(await failure(new VoiceModelStore({ root, fetch: none.fn }).download(port, new AbortController().signal, () => undefined))).toBe('network');

    const loop = fakeFetch(() => new Response(null, { status: 302, headers: { location: URLS.enc } }));
    expect(await failure(new VoiceModelStore({ root, fetch: loop.fn }).download(pinned(), new AbortController().signal, () => undefined))).toBe('network');
    expect(loop.calls.length).toBe(4);
  });

  it('gives up on a download that stalls', async () => {
    const { fn } = fakeFetch((url, init) =>
      url === URLS.enc
        ? new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                init?.signal?.addEventListener('abort', () => controller.error(new Error('aborted')));
              },
            }),
          )
        : serve(url, undefined),
    );
    const store = new VoiceModelStore({ root, fetch: fn, stallMs: 50 });
    expect(await failure(store.download(pinned(), new AbortController().signal, () => undefined))).toBe('network');
    expect(readdirSync(root)).toEqual([]);
  });

  it('stops when the person cancels', async () => {
    const stop = new AbortController();
    const { fn } = fakeFetch((url, init) => {
      if (url !== URLS.enc) return serve(url, undefined);
      stop.abort();
      return Promise.reject(init?.signal?.reason ?? new Error('aborted'));
    });
    const store = new VoiceModelStore({ root, fetch: fn });
    await expect(store.download(pinned(), stop.signal, () => undefined)).rejects.toBeInstanceOf(VoiceDownloadFailed);
    expect(readdirSync(root)).toEqual([]);
  });

  it('does not count a model as installed when its pins changed or a file was swapped', async () => {
    const { fn } = fakeFetch(serve);
    const store = new VoiceModelStore({ root, fetch: fn });
    await store.download(pinned(), new AbortController().signal, () => undefined);
    expect(await store.installed(pinned({ tok: { sha256: sha(Buffer.from('new')) } }))).toBe(false);

    const dir = store.dir(pinned());
    rmSync(path.join(dir, 'tokens.txt'));
    writeFileSync(path.join(root, 'elsewhere.txt'), TOK);
    symlinkSync(path.join(root, 'elsewhere.txt'), path.join(dir, 'tokens.txt'));
    expect(await store.installed(pinned())).toBe(false);
  });

  it('does not count a linked model folder as installed', async () => {
    const real = path.join(root, 'real');
    mkdirSync(real);
    symlinkSync(real, path.join(root, 'whisper-small'), process.platform === 'win32' ? 'junction' : 'dir');
    expect(await new VoiceModelStore({ root, fetch: fakeFetch(serve).fn }).installed(pinned())).toBe(false);
  });

  it('removes a model', async () => {
    const { fn } = fakeFetch(serve);
    const store = new VoiceModelStore({ root, fetch: fn });
    await store.download(pinned(), new AbortController().signal, () => undefined);
    await store.remove(pinned());
    expect(existsSync(store.dir(pinned()))).toBe(false);
    expect(await store.installed(pinned())).toBe(false);
  });
});
