import { describe, expect, it } from 'vitest';
import {
  VOICE_MAX_SAMPLES,
  VOICE_MIN_SAMPLES,
  parseIpcRequest,
  voiceSettingSchema,
  voiceStatusSchema,
  voiceTranscriptSchema,
  VOICE_TEXT_MAX,
} from '../src/index.js';

describe('voice.* requests (P12-B3)', () => {
  it('takes one hold of samples as a Float32Array between a tenth of a second and 30 seconds', () => {
    expect(parseIpcRequest('voice.transcribe', { pcm: new Float32Array(VOICE_MIN_SAMPLES) }).ok).toBe(true);
    expect(parseIpcRequest('voice.transcribe', { pcm: new Float32Array(VOICE_MAX_SAMPLES) }).ok).toBe(true);
    expect(parseIpcRequest('voice.transcribe', { pcm: new Float32Array(VOICE_MIN_SAMPLES - 1) }).ok).toBe(false);
    expect(parseIpcRequest('voice.transcribe', { pcm: new Float32Array(VOICE_MAX_SAMPLES + 1) }).ok).toBe(false);
  });

  it('refuses samples in any other shape: plain arrays, other typed arrays, extra keys', () => {
    expect(parseIpcRequest('voice.transcribe', { pcm: Array.from({ length: VOICE_MIN_SAMPLES }, () => 0) }).ok).toBe(false);
    expect(parseIpcRequest('voice.transcribe', { pcm: new Float64Array(VOICE_MIN_SAMPLES) }).ok).toBe(false);
    expect(parseIpcRequest('voice.transcribe', { pcm: new Float32Array(VOICE_MIN_SAMPLES), text: 'x' }).ok).toBe(false);
  });

  it('never echoes the samples in a refusal', () => {
    const result = parseIpcRequest('voice.transcribe', { pcm: new Float32Array(3).fill(0.25) });
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain('0.25');
  });

  it('takes a known model and switch only', () => {
    expect(parseIpcRequest('voice.set', { on: true, model: 'whisper-turbo' }).ok).toBe(true);
    expect(parseIpcRequest('voice.set', { on: true, model: 'whisper-large' }).ok).toBe(false);
    expect(parseIpcRequest('voice.set', { on: true, model: 'whisper-turbo', language: 'en' }).ok).toBe(false);
    expect(parseIpcRequest('voice.download', { model: 'cohere-transcribe' }).ok).toBe(true);
    expect(parseIpcRequest('voice.download', { model: 'cohere-transcribe', url: 'https://example.com' }).ok).toBe(false);
    expect(parseIpcRequest('voice.remove', { model: 'whisper-small' }).ok).toBe(true);
    expect(parseIpcRequest('voice.cancelDownload', {}).ok).toBe(true);
    expect(parseIpcRequest('voice.status', {}).ok).toBe(true);
  });

  it('a setting saved with the old language field still loads, without it', () => {
    expect(voiceSettingSchema.parse({ on: true, model: 'cohere-transcribe', language: 'ar' })).toEqual({ on: true, model: 'cohere-transcribe' });
  });

  it('checks the answers: a status with no models is fine, a transcript has a cap', () => {
    expect(
      voiceStatusSchema.safeParse({
        setting: { on: false, model: 'whisper-turbo' },
        engine: false,
        models: [],
        download: null,
        ready: false,
      }).success,
    ).toBe(true);
    expect(voiceTranscriptSchema.safeParse({ text: 'x'.repeat(VOICE_TEXT_MAX + 1) }).success).toBe(false);
  });
});
