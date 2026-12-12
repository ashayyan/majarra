/**
 * P12-B3: records one hold of the mic button. The microphone is opened when the button goes down
 * and closed the moment it comes up; the sound stays in memory, is turned into 16 kHz samples for
 * main, and is dropped. Nothing is written or uploaded from here.
 *
 * Chromium records Opus in WebM; decoding it in an AudioContext at 16 kHz gives the samples
 * Whisper wants without an AudioWorklet or a script file.
 */
import { VOICE_MAX_SECONDS, VOICE_SAMPLE_RATE } from '../bridge';

export interface CaptureDeps {
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
  createRecorder(stream: MediaStream): MediaRecorder;
  decode(data: ArrayBuffer): Promise<AudioBuffer>;
}

export interface Recording {
  /** Stop and return the samples; null when nothing usable was heard. */
  stop(): Promise<Float32Array | null>;
  /** Stop and drop everything. */
  cancel(): void;
}

export const MAX_SAMPLES = VOICE_SAMPLE_RATE * VOICE_MAX_SECONDS;

export const browserCapture: CaptureDeps = {
  getUserMedia: (constraints) => navigator.mediaDevices.getUserMedia(constraints),
  createRecorder: (stream) =>
    new MediaRecorder(stream, MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? { mimeType: 'audio/webm;codecs=opus' } : undefined),
  decode: async (data) => {
    const context = new AudioContext({ sampleRate: VOICE_SAMPLE_RATE });
    try {
      return await context.decodeAudioData(data);
    } finally {
      void context.close();
    }
  },
};

/** One channel at 16 kHz, cut at 30 seconds. */
export function monoSamples(audio: AudioBuffer): Float32Array {
  const length = Math.min(audio.length, MAX_SAMPLES);
  const out = new Float32Array(length);
  const channels = Math.max(1, audio.numberOfChannels);
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const data = audio.getChannelData(c);
    for (let i = 0; i < length; i++) out[i] = (out[i] ?? 0) + (data[i] ?? 0) / channels;
  }
  return out;
}

export async function startRecording(deps: CaptureDeps = browserCapture): Promise<Recording> {
  const stream = await deps.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    video: false,
  });
  const release = () => {
    for (const track of stream.getTracks()) track.stop();
  };
  let recorder: MediaRecorder;
  try {
    recorder = deps.createRecorder(stream);
  } catch (error) {
    release();
    throw error;
  }
  let chunks: Blob[] = [];
  recorder.addEventListener('dataavailable', (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  });
  const stopped = new Promise<void>((resolve) => recorder.addEventListener('stop', () => resolve(), { once: true }));
  recorder.start();
  let done = false;

  return {
    async stop() {
      if (done) return null;
      done = true;
      if (recorder.state !== 'inactive') recorder.stop();
      release();
      await stopped;
      const sound = new Blob(chunks, { type: recorder.mimeType });
      chunks = [];
      if (sound.size === 0) return null;
      try {
        return monoSamples(await deps.decode(await sound.arrayBuffer()));
      } catch {
        return null;
      }
    },
    cancel() {
      if (done) return;
      done = true;
      if (recorder.state !== 'inactive') recorder.stop();
      release();
      chunks = [];
    },
  };
}
