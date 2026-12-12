import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { VoiceSetting } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VoiceModelStore } from '../../src/voice/model-store.js';
import { VOICE_MODELS, type VoiceModel } from '../../src/voice/models.js';
import { recognizerConfig, VoiceError, VoiceService, type TranscriberFactory } from '../../src/voice/voice-service.js';

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('missing test value');
  return value;
}

const BYTES = Buffer.from('model-file');
const SHA = createHash('sha256').update(BYTES).digest('hex');
const URL_OF = (name: string) => `https://huggingface.co/x/resolve/main/${name}`;

function pinnedModel(id: VoiceModel['id'], kind: VoiceModel['kind'], needsLanguage: boolean): VoiceModel {
  const f = (role: 'encoder' | 'decoder' | 'tokens', name: string) => ({ role, name, url: URL_OF(name), bytes: BYTES.length, sha256: SHA });
  return { id, kind, approxBytes: 1, needsLanguage, licence: 'test', files: [f('encoder', 'e.onnx'), f('decoder', 'd.onnx'), f('tokens', 't.txt')] };
}

const MODELS = [pinnedModel('whisper-turbo', 'whisper', false), pinnedModel('cohere-transcribe', 'cohere', true), must(VOICE_MODELS[2])];

const serveFetch = (async () => new Response(new Blob([BYTES]).stream())) as typeof fetch;

function memorySettings(initial: VoiceSetting) {
  let value = initial;
  return { get: () => value, set: (s: VoiceSetting) => (value = s) };
}

let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'majarra-voice-svc-'));
});
afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(root, { recursive: true, force: true });
});

const SPOKEN = 'مرحبا، احجز لي موعدا يوم الخميس';

function setup(options: { engine?: TranscriberFactory | null; fetch?: typeof fetch; on?: boolean } = {}) {
  const logs: Record<string, unknown>[] = [];
  const transcribe = vi.fn<(samples: Float32Array) => Promise<string>>(async () => `  ${SPOKEN}  `);
  const close = vi.fn();
  const factory = vi.fn<TranscriberFactory>(async () => ({ transcribe, close }));
  const service = new VoiceService({
    settings: memorySettings({ on: options.on ?? true, model: 'whisper-turbo', language: 'ar' }),
    store: new VoiceModelStore({ root, fetch: options.fetch ?? serveFetch }),
    engine: options.engine === undefined ? factory : options.engine,
    log: (e) => logs.push(e),
    models: MODELS,
  });
  return { service, logs, transcribe, close, factory };
}

const second = () => new Float32Array(16_000).fill(0.1);

describe('VoiceService', () => {
  it('is not ready and hides the mic until a model is downloaded', async () => {
    const { service } = setup();
    const status = await service.status();
    expect(status.ready).toBe(false);
    expect(status.engine).toBe(true);
    expect(status.models.map((m) => [m.id, m.available, m.installed])).toEqual([
      ['whisper-turbo', true, false],
      ['cohere-transcribe', true, false],
      ['whisper-small', false, false],
    ]);
    expect(await service.micAllowed()).toBe(false);
    await expect(service.transcribe(second())).rejects.toMatchObject({ code: 'VOICE_NOT_READY' });
  });

  it('downloads a model, then is ready while voice is on', async () => {
    const { service, logs } = setup();
    const started = await service.startDownload('whisper-turbo');
    expect(started.download?.state).toBe('running');
    await service.settled();
    const status = await service.status();
    expect(status.download).toBeNull();
    expect(status.ready).toBe(true);
    expect(await service.micAllowed()).toBe(true);
    expect(service.readyNow()).toBe(true);
    expect(logs.map((l) => l.event)).toEqual(['voice-download-started', 'voice-download-done']);

    await service.set({ on: false, model: 'whisper-turbo', language: 'ar' });
    expect(await service.micAllowed()).toBe(false);
    expect(service.readyNow()).toBe(false);
  });

  it('refuses to download a model that is not pinned, and a second download at once', async () => {
    const { service } = setup();
    await expect(service.startDownload('whisper-small')).rejects.toMatchObject({ code: 'VOICE_NOT_AVAILABLE' });
    await service.startDownload('whisper-turbo');
    await expect(service.startDownload('cohere-transcribe')).rejects.toMatchObject({ code: 'VOICE_BUSY' });
    await service.settled();
  });

  it('reports a failed download with its reason', async () => {
    const { service } = setup({ fetch: (async () => new Response(null, { status: 500 })) as typeof fetch });
    await service.startDownload('whisper-turbo');
    await service.settled();
    const status = await service.status();
    expect(status.download).toMatchObject({ model: 'whisper-turbo', state: 'failed', error: 'network' });
    expect(status.ready).toBe(false);
  });

  it('cancels a running download without reporting a failure', async () => {
    const hang = (async (_u: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        if (init?.signal?.aborted) reject(new Error('aborted'));
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      })) as typeof fetch;
    const { service, logs } = setup({ fetch: hang });
    await service.startDownload('whisper-turbo');
    const status = await service.cancelDownload();
    expect(status.download).toBeNull();
    expect(logs.map((l) => l.event)).toContain('voice-download-cancelled');
  });

  it('turns speech into text without any network call and logs only seconds and model', async () => {
    const { service, logs, transcribe } = setup();
    await service.startDownload('whisper-turbo');
    await service.settled();
    const network = vi.fn(async () => {
      throw new Error('no network while transcribing');
    });
    vi.stubGlobal('fetch', network);
    const samples = second();
    const { text } = await service.transcribe(samples);
    expect(text).toBe(SPOKEN);
    expect(network).not.toHaveBeenCalled();
    // The engine got a copy; the caller's samples are untouched and the copy is wiped after.
    expect(samples[0]).toBeCloseTo(0.1);
    const given = must(transcribe.mock.calls[0])[0];
    expect(given).not.toBe(samples);
    expect(given.every((v) => v === 0)).toBe(true);
    expect(logs.at(-1)).toEqual({ event: 'voice-transcribed', model: 'whisper-turbo', seconds: 1 });
    expect(JSON.stringify(logs)).not.toContain(SPOKEN);
  });

  it('cleans bad samples and refuses a length outside the limits', async () => {
    const { service, transcribe } = setup();
    await service.startDownload('whisper-turbo');
    await service.settled();
    const odd = second();
    odd[0] = Number.NaN;
    odd[1] = 5;
    odd[2] = -Infinity;
    let seen: number[] = [];
    transcribe.mockImplementationOnce(async (s: Float32Array) => {
      seen = Array.from(s.subarray(0, 3));
      return 'x';
    });
    await service.transcribe(odd);
    expect(seen).toEqual([0, 1, 0]);
    await expect(service.transcribe(new Float32Array(100))).rejects.toMatchObject({ code: 'VOICE_FAILED' });
    await expect(service.transcribe(new Float32Array(16_000 * 31))).rejects.toMatchObject({ code: 'VOICE_FAILED' });
  });

  it('loads the model once, and again when the model or language changes', async () => {
    const { service, factory, close } = setup();
    await service.startDownload('whisper-turbo');
    await service.settled();
    await service.startDownload('cohere-transcribe');
    await service.settled();
    await service.transcribe(second());
    await service.transcribe(second());
    expect(factory).toHaveBeenCalledTimes(1);
    expect(must(factory.mock.calls[0])[1].encoder).toBe(path.join(root, 'whisper-turbo', 'e.onnx'));

    await service.set({ on: true, model: 'cohere-transcribe', language: 'en' });
    await service.transcribe(second());
    expect(factory).toHaveBeenCalledTimes(2);
    expect(must(factory.mock.calls[1])[2]).toBe('en');
    await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  });

  it('answers VOICE_FAILED when the engine fails, and logs no text', async () => {
    const { service, transcribe, logs } = setup();
    await service.startDownload('whisper-turbo');
    await service.settled();
    transcribe.mockRejectedValueOnce(new Error(`engine said ${SPOKEN}`));
    const error = await service.transcribe(second()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(VoiceError);
    expect((error as VoiceError).code).toBe('VOICE_FAILED');
    expect(JSON.stringify(logs)).not.toContain(SPOKEN);
  });

  it('is never ready when the speech engine is not shipped for this PC', async () => {
    const { service } = setup({ engine: null });
    await service.startDownload('whisper-turbo');
    await service.settled();
    const status = await service.status();
    expect(status.engine).toBe(false);
    expect(status.ready).toBe(false);
  });

  it('removes a model, but not one that is downloading', async () => {
    const { service } = setup();
    await service.startDownload('whisper-turbo');
    await expect(service.remove('whisper-turbo')).rejects.toMatchObject({ code: 'VOICE_BUSY' });
    await service.settled();
    const status = await service.remove('whisper-turbo');
    expect(must(status.models[0]).installed).toBe(false);
    expect(status.ready).toBe(false);
  });
});

describe('recognizerConfig', () => {
  const paths = { encoder: 'e', decoder: 'd', tokens: 't' };
  it('lets Whisper detect the language', () => {
    const c = recognizerConfig(must(MODELS[0]), paths, 'ar', 2);
    expect(c.featConfig).toEqual({ sampleRate: 16000, featureDim: 80 });
    expect(c.modelConfig).toMatchObject({ tokens: 't', numThreads: 2, provider: 'cpu', whisper: { encoder: 'e', decoder: 'd', language: '' } });
  });
  it('tells Cohere Transcribe the language', () => {
    const c = recognizerConfig(must(MODELS[1]), paths, 'ar', 2);
    expect(c.modelConfig).toMatchObject({ cohereTranscribe: { encoder: 'e', decoder: 'd', language: 'ar', usePunct: 1, useItn: 1 } });
  });
});
