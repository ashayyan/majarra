import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VoiceError, VoiceModelStore, VoiceService, type TranscriberFactory, type VoiceModel } from '@majarra/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultHandlers } from '../src/handlers.js';
import { NotImplementedError, VoiceRuleError } from '../src/ipc-router.js';
import { SETTINGS_FILE_NAME } from '../src/locale.js';
import { isAllowedNavigation } from '../src/security.js';
import {
  loadSherpa,
  micPermissionCheck,
  micPermissionRequest,
  openVoiceSettings,
  sherpaBase,
  voiceThreads,
  type MicRule,
  type PermissionContents,
} from '../src/voice.js';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'majarra-voice-main-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('openVoiceSettings (P12-B3)', () => {
  it('is off in a fresh profile, in the UI language', () => {
    expect(openVoiceSettings(tempDir(), () => 'en').get()).toEqual({ on: false, model: 'whisper-turbo', language: 'en' });
  });

  it('keeps the choice across restarts, next to the language', () => {
    const dir = tempDir();
    writeFileSync(join(dir, SETTINGS_FILE_NAME), JSON.stringify({ locale: 'ar' }));
    openVoiceSettings(dir, () => 'ar').set({ on: true, model: 'cohere-transcribe', language: 'ar' });
    expect(JSON.parse(readFileSync(join(dir, SETTINGS_FILE_NAME), 'utf8'))).toEqual({
      locale: 'ar',
      voice: { on: true, model: 'cohere-transcribe', language: 'ar' },
    });
    expect(openVoiceSettings(dir, () => 'en').get()).toEqual({ on: true, model: 'cohere-transcribe', language: 'ar' });
  });

  it('a broken saved value means off', () => {
    const dir = tempDir();
    writeFileSync(join(dir, SETTINGS_FILE_NAME), JSON.stringify({ voice: { on: true, model: 'other', language: 'ar' } }));
    expect(openVoiceSettings(dir, () => 'ar').get().on).toBe(false);
  });
});

describe('the microphone rule (P12-B3)', () => {
  const OWN = 'app://majarra/index.html';
  const main: PermissionContents = { getURL: () => OWN };
  const bar: PermissionContents = { getURL: () => `${OWN}#ask-bar` };
  const other: PermissionContents = { getURL: () => OWN };
  function rule(ready: boolean): MicRule {
    return {
      ownWindow: (c) => c === main || c === bar,
      ready: async () => ready,
      readyNow: () => ready,
      isOwnPage: isAllowedNavigation,
    };
  }
  function ask(r: MicRule, contents: PermissionContents | null, permission: string, details: object | undefined): Promise<boolean> {
    return new Promise((resolve) => micPermissionRequest(r)(contents, permission, resolve, details));
  }

  it('lets Majarra’s own two windows use the microphone alone while voice is ready', async () => {
    expect(await ask(rule(true), main, 'media', { mediaTypes: ['audio'], requestingUrl: OWN, isMainFrame: true })).toBe(true);
    expect(await ask(rule(true), bar, 'media', { mediaTypes: ['audio'], requestingUrl: `${OWN}#ask-bar` })).toBe(true);
    expect(micPermissionCheck(rule(true))(main, 'media', 'app://majarra', { mediaType: 'audio', requestingUrl: OWN })).toBe(true);
  });

  it('refuses while voice is off or no model is ready', async () => {
    expect(await ask(rule(false), main, 'media', { mediaTypes: ['audio'], requestingUrl: OWN })).toBe(false);
    expect(micPermissionCheck(rule(false))(main, 'media', 'app://majarra', { mediaType: 'audio' })).toBe(false);
  });

  it('never grants the camera, the screen or anything else', async () => {
    for (const types of [['video'], ['audio', 'video'], []]) {
      expect(await ask(rule(true), main, 'media', { mediaTypes: types, requestingUrl: OWN })).toBe(false);
    }
    for (const permission of ['notifications', 'geolocation', 'display-capture', 'clipboard-read', 'midi']) {
      expect(await ask(rule(true), main, permission, { mediaTypes: ['audio'] })).toBe(false);
      expect(micPermissionCheck(rule(true))(main, permission, 'app://majarra', { mediaType: 'audio' })).toBe(false);
    }
    expect(micPermissionCheck(rule(true))(main, 'media', 'app://majarra', { mediaType: 'video' })).toBe(false);
  });

  it('refuses any other window, page or frame', async () => {
    const r = rule(true);
    expect(await ask(r, other, 'media', { mediaTypes: ['audio'], requestingUrl: OWN })).toBe(false);
    expect(await ask(r, null, 'media', { mediaTypes: ['audio'] })).toBe(false);
    expect(await ask(r, main, 'media', { mediaTypes: ['audio'], requestingUrl: 'https://example.com/' })).toBe(false);
    expect(await ask(r, main, 'media', { mediaTypes: ['audio'], requestingUrl: OWN, isMainFrame: false })).toBe(false);
    const away: PermissionContents = { getURL: () => 'https://example.com/' };
    const loose: MicRule = { ...r, ownWindow: () => true };
    expect(await ask(loose, away, 'media', { mediaTypes: ['audio'] })).toBe(false);
    expect(micPermissionCheck(r)(other, 'media', 'app://majarra', { mediaType: 'audio' })).toBe(false);
    expect(micPermissionCheck(r)(main, 'media', 'https://example.com', { mediaType: 'audio', requestingUrl: 'https://example.com/' })).toBe(false);
  });

  it('refuses when the readiness check fails', async () => {
    const broken: MicRule = { ...rule(true), ready: async () => Promise.reject(new Error('disk')) };
    expect(await ask(broken, main, 'media', { mediaTypes: ['audio'], requestingUrl: OWN })).toBe(false);
  });
});

describe('the speech engine (P12-B3)', () => {
  it('loads sherpa-onnx on this PC from the app’s own node_modules', () => {
    const sherpa = loadSherpa(sherpaBase(false, '/nowhere', join(__dirname, '..')), () => undefined);
    expect(typeof sherpa?.OfflineRecognizer.createAsync).toBe('function');
  });

  it('is simply unavailable where it is not shipped, and says so in the log without a path', () => {
    const logs: object[] = [];
    expect(loadSherpa(sherpaBase(true, join(tempDir(), 'resources'), '/app'), (e) => logs.push(e))).toBeNull();
    expect(logs).toEqual([{ event: 'voice-engine-unavailable' }]);
  });

  it('looks in the installed app’s voice folder', () => {
    expect(sherpaBase(true, join('r'), 'a')).toBe(join('r', 'voice', 'package.json'));
    expect(sherpaBase(false, 'r', join('a'))).toBe(join('a', 'package.json'));
  });

  it('uses a few threads, never the whole PC', () => {
    expect(voiceThreads(1)).toBe(1);
    expect(voiceThreads(8)).toBe(4);
    expect(voiceThreads(32)).toBe(4);
  });
});

describe('voice.* handlers (P12-B3)', () => {
  it('answer NOT_IMPLEMENTED without the voice service', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['voice.status']({})).rejects.toBeInstanceOf(NotImplementedError);
    await expect(handlers['voice.transcribe']({ pcm: new Float32Array(16_000) })).rejects.toBeInstanceOf(NotImplementedError);
  });

  it('pass the text back to the window that asked, and turn voice errors into rule codes', async () => {
    const store = new VoiceModelStore({ root: tempDir(), fetch: vi.fn() as unknown as typeof fetch });
    const voice = new VoiceService({
      settings: openVoiceSettings(tempDir(), () => 'ar'),
      store,
      engine: null,
    });
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', voice });
    const status = await handlers['voice.status']({});
    expect(status.ready).toBe(false);
    expect(status.engine).toBe(false);
    await expect(handlers['voice.download']({ model: 'whisper-turbo' })).rejects.toEqual(new VoiceRuleError('VOICE_NOT_AVAILABLE'));
    await expect(handlers['voice.transcribe']({ pcm: new Float32Array(16_000) })).rejects.toEqual(new VoiceRuleError('VOICE_NOT_READY'));

    const pinned: VoiceModel = {
      id: 'whisper-turbo',
      kind: 'whisper',
      approxBytes: 1,
      needsLanguage: false,
      licence: 'test',
      files: [],
    };
    const engine: TranscriberFactory = async () => ({ transcribe: async () => 'مرحبا', close: () => undefined });
    const ready = new VoiceService({
      settings: { get: () => ({ on: true, model: 'whisper-turbo', language: 'ar' }), set: (s) => s },
      store: { installed: async () => true, dir: () => tempDir() } as unknown as VoiceModelStore,
      engine,
      models: [pinned],
    });
    const readyHandlers = createDefaultHandlers({ appVersion: '0.0.0', voice: ready });
    await expect(readyHandlers['voice.transcribe']({ pcm: new Float32Array(16_000) })).resolves.toEqual({ text: 'مرحبا' });
    expect(new VoiceError('VOICE_FAILED').code).toBe('VOICE_FAILED');
  });
});
