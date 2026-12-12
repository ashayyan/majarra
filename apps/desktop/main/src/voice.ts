import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { recognizerConfig, type Transcriber, type TranscriberFactory, type VoiceSettingsStore } from '@majarra/core';
import { VOICE_SAMPLE_RATE, voiceSettingSchema, type VoiceLanguage, type VoiceSetting } from '@majarra/shared';
import { SETTINGS_FILE_NAME, readSettingsFile, writeSettingsKey } from './locale.js';

/**
 * P12-B3: voice input, main's side. The setting in settings.json, the speech engine
 * (sherpa-onnx, loaded from its own folder next to the app) and the microphone rule.
 */

const SETTINGS_KEY = 'voice';

/** Off until the person turns it on; the first model offered is Whisper turbo. */
export function openVoiceSettings(dataDir: string, language: () => VoiceLanguage): VoiceSettingsStore {
  const file = path.join(dataDir, SETTINGS_FILE_NAME);
  const parsed = voiceSettingSchema.safeParse(readSettingsFile(file)?.[SETTINGS_KEY]);
  let current: VoiceSetting | null = parsed.success ? parsed.data : null;
  return {
    get: () => current ?? { on: false, model: 'whisper-turbo', language: language() },
    set(setting) {
      current = { on: setting.on, model: setting.model, language: setting.language };
      writeSettingsKey(dataDir, file, SETTINGS_KEY, current);
      return current;
    },
  };
}

/** The part of sherpa-onnx-node Majarra uses. */
interface SherpaStream {
  acceptWaveform(wave: { sampleRate: number; samples: Float32Array }): void;
}
interface SherpaRecognizer {
  createStream(): SherpaStream;
  decodeAsync(stream: SherpaStream): Promise<{ text?: unknown }>;
}
export interface SherpaModule {
  OfflineRecognizer: { createAsync(config: unknown): Promise<SherpaRecognizer> };
}

/**
 * Where sherpa-onnx-node is: in the installed app, `resources/voice/node_modules` (copied there by
 * scripts/stage-voice.mjs, outside the asar because it is native); in development, this package's
 * own node_modules.
 */
export function sherpaBase(packaged: boolean, resourcesPath: string, appPath: string): string {
  return packaged ? path.join(resourcesPath, 'voice', 'package.json') : path.join(appPath, 'package.json');
}

/**
 * Load the speech engine. Null where it is not shipped for this PC or fails to load: voice then
 * shows as not available and the mic stays hidden. Loaded only when first needed.
 */
export function loadSherpa(base: string, log: (entry: { event: string }) => void): SherpaModule | null {
  try {
    // An exact folder, so node never walks up and loads some other copy it happens to find.
    const sherpa = createRequire(base)(path.join(path.dirname(base), 'node_modules', 'sherpa-onnx-node')) as Partial<SherpaModule> | null;
    if (typeof sherpa?.OfflineRecognizer?.createAsync !== 'function') throw new Error('no recognizer');
    return sherpa as SherpaModule;
  } catch {
    log({ event: 'voice-engine-unavailable' });
    return null;
  }
}

/** A few threads: fast enough for a 30-second hold without taking the whole PC. */
export function voiceThreads(cores = availableParallelism()): number {
  return Math.max(1, Math.min(4, Math.floor(cores / 2)));
}

export function sherpaTranscriber(sherpa: SherpaModule): TranscriberFactory {
  return async (model, paths, language) => {
    let recognizer: SherpaRecognizer | null = await sherpa.OfflineRecognizer.createAsync(
      recognizerConfig(model, paths, language, voiceThreads()),
    );
    const transcriber: Transcriber = {
      async transcribe(samples) {
        if (recognizer === null) throw new Error('closed');
        const stream = recognizer.createStream();
        stream.acceptWaveform({ sampleRate: VOICE_SAMPLE_RATE, samples });
        const result = await recognizer.decodeAsync(stream);
        return typeof result.text === 'string' ? result.text : '';
      },
      close() {
        // sherpa-onnx frees the model when the recognizer is collected.
        recognizer = null;
      },
    };
    return transcriber;
  };
}

/** The bits of Electron's permission calls the microphone rule reads. */
export interface PermissionContents {
  getURL(): string;
}
export interface MediaRequestDetails {
  mediaTypes?: readonly string[];
  requestingUrl?: string;
  isMainFrame?: boolean;
}
export interface MediaCheckDetails {
  mediaType?: string;
  requestingUrl?: string;
  isMainFrame?: boolean;
}

export interface MicRule {
  /** Majarra's own main window or ask bar; never a bot's page, the print window or anything else. */
  ownWindow(contents: PermissionContents | null): boolean;
  /** Voice is on and a model is ready. */
  ready(): Promise<boolean>;
  /** The last known answer of ready(), for Chromium's synchronous checks. */
  readyNow(): boolean;
  isOwnPage(url: string): boolean;
}

function ownMainFrame(rule: MicRule, contents: PermissionContents | null, url: string | undefined, mainFrame: boolean | undefined): boolean {
  if (contents === null || !rule.ownWindow(contents)) return false;
  if (mainFrame === false) return false;
  return rule.isOwnPage(contents.getURL()) && (url === undefined || url === '' || rule.isOwnPage(url));
}

/**
 * The session's permission request handler. Everything is refused, as before, except the
 * microphone alone ('media' asking for audio and nothing else) for Majarra's own two windows while
 * voice is on and a model is ready.
 */
export function micPermissionRequest(rule: MicRule) {
  return (
    contents: PermissionContents | null,
    permission: string,
    callback: (granted: boolean) => void,
    details: MediaRequestDetails | undefined,
  ): void => {
    const types = details?.mediaTypes ?? [];
    if (
      permission !== 'media' ||
      types.length === 0 ||
      types.some((t) => t !== 'audio') ||
      !ownMainFrame(rule, contents, details?.requestingUrl, details?.isMainFrame)
    ) {
      callback(false);
      return;
    }
    rule.ready().then(callback, () => callback(false));
  };
}

/** The session's permission check handler, with the same rule. */
export function micPermissionCheck(rule: MicRule) {
  return (contents: PermissionContents | null, permission: string, _origin: string, details: MediaCheckDetails | undefined): boolean =>
    permission === 'media' &&
    details?.mediaType === 'audio' &&
    ownMainFrame(rule, contents, details.requestingUrl, details.isMainFrame) &&
    rule.readyNow();
}
