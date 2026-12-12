import path from 'node:path';
import {
  VOICE_MAX_SAMPLES,
  VOICE_MIN_SAMPLES,
  VOICE_SAMPLE_RATE,
  VOICE_TEXT_MAX,
  type VoiceDownload,
  type VoiceErrorCode,
  type VoiceLanguage,
  type VoiceModelId,
  type VoiceSetting,
  type VoiceStatus,
} from '@majarra/shared';
import { downloadBytes, findVoiceModel, isPinned, VOICE_MODELS, type VoiceModel } from './models.js';
import { VoiceDownloadFailed, type VoiceModelStore } from './model-store.js';

/**
 * P12-B3: voice input on the PC. Holds the setting, the downloads and one loaded model, and
 * turns one hold's samples into text. The rules from docs/trials/T12-voice.md live here and in
 * main's microphone permission:
 * - The samples are only ever in memory: never written, never logged, dropped after the call.
 * - Transcribing makes no network call; the engine reads local files only.
 * - The text is returned to the window that asked, which puts it in its text box. Nothing here
 *   sends it anywhere.
 * - The log gets the length in seconds and the model, never the text.
 */

export class VoiceError extends Error {
  constructor(readonly code: VoiceErrorCode) {
    super(code);
    this.name = 'VoiceError';
  }
}

/** One loaded model. */
export interface Transcriber {
  transcribe(samples: Float32Array): Promise<string>;
  close(): void;
}

/** The paths sherpa-onnx is given, by role. */
export interface VoiceModelPaths {
  encoder: string;
  decoder: string;
  tokens: string;
}

/** Loads a model. Null where the speech engine is not shipped for this PC or failed to load. */
export type TranscriberFactory = (model: VoiceModel, paths: VoiceModelPaths, language: VoiceLanguage) => Promise<Transcriber>;

export interface VoiceSettingsStore {
  get(): VoiceSetting;
  set(setting: VoiceSetting): VoiceSetting;
}

export interface VoiceServiceOptions {
  settings: VoiceSettingsStore;
  store: VoiceModelStore;
  engine: TranscriberFactory | null;
  log?: (entry: { event: string } & Record<string, unknown>) => void;
  models?: readonly VoiceModel[];
}

interface RunningDownload {
  model: VoiceModelId;
  controller: AbortController;
  receivedBytes: number;
  totalBytes: number;
  done: Promise<void>;
}

/** sherpa-onnx's recognizer config for a model, from the paths of its files. */
export function recognizerConfig(model: VoiceModel, paths: VoiceModelPaths, language: VoiceLanguage, threads: number) {
  const common = { tokens: paths.tokens, numThreads: threads, provider: 'cpu', debug: 0 };
  const modelConfig =
    model.kind === 'whisper'
      ? // An empty language lets Whisper detect it, so mixed Arabic and English works.
        { ...common, whisper: { encoder: paths.encoder, decoder: paths.decoder, language: '', task: 'transcribe' } }
      : { ...common, cohereTranscribe: { encoder: paths.encoder, decoder: paths.decoder, language, usePunct: 1, useItn: 1 } };
  return { featConfig: { sampleRate: VOICE_SAMPLE_RATE, featureDim: 80 }, modelConfig, decodingMethod: 'greedy_search' };
}

export class VoiceService {
  readonly #settings: VoiceSettingsStore;
  readonly #store: VoiceModelStore;
  readonly #engine: TranscriberFactory | null;
  readonly #log: NonNullable<VoiceServiceOptions['log']>;
  readonly #models: readonly VoiceModel[];
  #download: RunningDownload | null = null;
  #failed: VoiceDownload | null = null;
  #loaded: { key: string; transcriber: Promise<Transcriber> } | null = null;
  #lastReady = false;

  constructor(options: VoiceServiceOptions) {
    this.#settings = options.settings;
    this.#store = options.store;
    this.#engine = options.engine;
    this.#log = options.log ?? (() => undefined);
    this.#models = options.models ?? VOICE_MODELS;
  }

  async status(): Promise<VoiceStatus> {
    const setting = this.#settings.get();
    const models = await Promise.all(
      this.#models.map(async (m) => ({
        id: m.id,
        bytes: downloadBytes(m),
        available: isPinned(m),
        installed: this.#download?.model === m.id ? false : await this.#store.installed(m),
        needsLanguage: m.needsLanguage,
      })),
    );
    const chosen = models.find((m) => m.id === setting.model);
    const running = this.#download;
    const download: VoiceDownload | null = running
      ? { model: running.model, state: 'running', receivedBytes: running.receivedBytes, totalBytes: running.totalBytes, error: null }
      : this.#failed;
    const ready = setting.on && this.#engine !== null && chosen?.installed === true;
    this.#lastReady = ready;
    return { setting, engine: this.#engine !== null, models, download, ready };
  }

  /** Whether main may let one of Majarra's own windows use the microphone right now. */
  async micAllowed(): Promise<boolean> {
    return (await this.status()).ready;
  }

  /** The answer of the last status(), for checks that cannot wait. */
  readyNow(): boolean {
    return this.#lastReady;
  }

  async set(setting: VoiceSetting): Promise<VoiceStatus> {
    const before = this.#settings.get();
    this.#settings.set(setting);
    if (!setting.on || before.model !== setting.model || before.language !== setting.language) this.#unload();
    return this.status();
  }

  async startDownload(id: VoiceModelId): Promise<VoiceStatus> {
    const model = this.#model(id);
    if (!isPinned(model)) throw new VoiceError('VOICE_NOT_AVAILABLE');
    if (this.#download !== null) throw new VoiceError('VOICE_BUSY');
    if (await this.#store.installed(model)) return this.status();
    if (this.#loaded?.key.startsWith(`${id}:`)) this.#unload();
    const controller = new AbortController();
    const running: RunningDownload = {
      model: id,
      controller,
      receivedBytes: 0,
      totalBytes: downloadBytes(model),
      done: Promise.resolve(),
    };
    this.#failed = null;
    this.#download = running;
    this.#log({ event: 'voice-download-started', model: id });
    running.done = this.#store
      .download(model, controller.signal, (p) => {
        running.receivedBytes = p.receivedBytes;
        running.totalBytes = p.totalBytes;
      })
      .then(
        () => this.#log({ event: 'voice-download-done', model: id }),
        (error: unknown) => {
          if (controller.signal.aborted) {
            this.#log({ event: 'voice-download-cancelled', model: id });
            return;
          }
          const reason = error instanceof VoiceDownloadFailed ? error.reason : 'network';
          this.#failed = { model: id, state: 'failed', receivedBytes: running.receivedBytes, totalBytes: running.totalBytes, error: reason };
          this.#log({ event: 'voice-download-failed', model: id, reason });
        },
      )
      .finally(() => {
        if (this.#download === running) this.#download = null;
      });
    return this.status();
  }

  /** Resolves once the running download (if any) has finished, failed or stopped. */
  async settled(): Promise<void> {
    await this.#download?.done;
  }

  async cancelDownload(): Promise<VoiceStatus> {
    const running = this.#download;
    if (running) {
      running.controller.abort();
      await running.done;
    }
    this.#failed = null;
    return this.status();
  }

  async remove(id: VoiceModelId): Promise<VoiceStatus> {
    const model = this.#model(id);
    if (this.#download?.model === id) throw new VoiceError('VOICE_BUSY');
    if (this.#loaded?.key.startsWith(`${id}:`)) this.#unload();
    await this.#store.remove(model);
    this.#log({ event: 'voice-model-removed', model: id });
    return this.status();
  }

  async transcribe(samples: Float32Array): Promise<{ text: string }> {
    if (samples.length < VOICE_MIN_SAMPLES || samples.length > VOICE_MAX_SAMPLES) throw new VoiceError('VOICE_FAILED');
    const status = await this.status();
    if (!status.ready || this.#engine === null) throw new VoiceError('VOICE_NOT_READY');
    const { model: id, language } = status.setting;
    const model = this.#model(id);
    const seconds = Math.round((samples.length / VOICE_SAMPLE_RATE) * 10) / 10;
    // A copy with any NaN or infinity zeroed and loud samples clipped; the caller's array is untouched.
    const clean = new Float32Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      const v = samples[i] ?? 0;
      clean[i] = Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0;
    }
    try {
      const transcriber = await this.#transcriber(model, language);
      const text = (await transcriber.transcribe(clean)).trim().slice(0, VOICE_TEXT_MAX);
      this.#log({ event: 'voice-transcribed', model: id, seconds });
      return { text };
    } catch {
      this.#log({ event: 'voice-failed', model: id, seconds });
      this.#unload();
      throw new VoiceError('VOICE_FAILED');
    } finally {
      clean.fill(0);
    }
  }

  close(): void {
    this.#download?.controller.abort();
    this.#unload();
  }

  #model(id: VoiceModelId): VoiceModel {
    const model = findVoiceModel(this.#models, id);
    if (model === null) throw new VoiceError('VOICE_NOT_AVAILABLE');
    return model;
  }

  #transcriber(model: VoiceModel, language: VoiceLanguage): Promise<Transcriber> {
    const key = `${model.id}:${model.needsLanguage ? language : '-'}`;
    if (this.#loaded?.key === key) return this.#loaded.transcriber;
    this.#unload();
    const engine = this.#engine;
    if (engine === null) return Promise.reject(new VoiceError('VOICE_NOT_READY'));
    const dir = this.#store.dir(model);
    const pathOf = (role: string) => path.join(dir, model.files.find((f) => f.role === role)?.name ?? '');
    const transcriber = engine(model, { encoder: pathOf('encoder'), decoder: pathOf('decoder'), tokens: pathOf('tokens') }, language);
    this.#loaded = { key, transcriber };
    return transcriber;
  }

  #unload(): void {
    const loaded = this.#loaded;
    this.#loaded = null;
    loaded?.transcriber.then((t) => t.close()).catch(() => undefined);
  }
}
