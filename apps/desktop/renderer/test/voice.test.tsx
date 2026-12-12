/** P12-B3: offline voice input: the bridge readers, the recording, the mic button and its settings. */
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '../src/i18n';
import { createMockBridge, type MockBridge, type MockBridgeOptions } from '../src/mockBridge';
import { VOICE_SAMPLE_RATE, type MajarraBridge } from '../src/bridge';
import { readVoiceStatus, transcribe, withTranscript } from '../src/voice/api';
import { monoSamples, startRecording, type CaptureDeps } from '../src/voice/capture';
import { MicButton } from '../src/voice/MicButton';
import { VoiceSection, voiceSize } from '../src/settings/VoiceSection';
import en from '../src/i18n/en.json';
import ar from '../src/i18n/ar.json';

/** The mock with a log of channel names in front of it (the mock itself is frozen). */
function logged(mock: MockBridge): { bridge: MajarraBridge; channels: string[] } {
  const channels: string[] = [];
  const bridge: MajarraBridge = {
    ...mock,
    channels: mock.channels,
    invoke: (channel, payload) => {
      channels.push(channel);
      return mock.invoke(channel, payload);
    },
  };
  return { bridge, channels };
}

const STATUS = {
  setting: { on: true, model: 'whisper-turbo', language: 'en' },
  engine: true,
  models: [{ id: 'whisper-turbo', bytes: 10, available: true, installed: true, needsLanguage: false }],
  download: null,
  ready: true,
};

function fakeAudio(samples: number): AudioBuffer {
  const data = new Float32Array(samples).fill(0.25);
  return { length: samples, numberOfChannels: 1, getChannelData: () => data } as unknown as AudioBuffer;
}

/** A stand-in microphone: records one blob, decodes it to `samples` samples, and counts stopped tracks. */
function fakeCapture(samples = VOICE_SAMPLE_RATE, opts: { deny?: boolean; empty?: boolean } = {}) {
  const stop = vi.fn();
  const constraints: MediaStreamConstraints[] = [];
  const deps: CaptureDeps = {
    getUserMedia: (c) => {
      constraints.push(c);
      if (opts.deny === true) return Promise.reject(new Error('NotAllowedError'));
      return Promise.resolve({ getTracks: () => [{ stop }] } as unknown as MediaStream);
    },
    createRecorder: () => {
      const target = new EventTarget() as EventTarget & { state: string; mimeType: string; start(): void; stop(): void };
      target.state = 'inactive';
      target.mimeType = 'audio/webm';
      target.start = () => {
        target.state = 'recording';
      };
      target.stop = () => {
        target.state = 'inactive';
        const chunk = new Event('dataavailable') as Event & { data: Blob };
        chunk.data = new Blob(opts.empty === true ? [] : ['sound'], { type: 'audio/webm' });
        target.dispatchEvent(chunk);
        target.dispatchEvent(new Event('stop'));
      };
      return target as unknown as MediaRecorder;
    },
    decode: () => Promise.resolve(fakeAudio(samples)),
  };
  return { deps, stop, constraints };
}

function renderMic(opts: MockBridgeOptions = { voice: { ready: true } }, capture = fakeCapture().deps, locale: 'en' | 'ar' = 'en') {
  const mock = createMockBridge(opts);
  const { bridge, channels } = logged(mock);
  const onText = vi.fn();
  const view = render(
    <I18nProvider locale={locale}>
      <MicButton bridge={bridge} onText={onText} capture={capture} />
    </I18nProvider>,
  );
  return { mock, onText, view, channels: () => channels };
}

async function hold(button: HTMLElement) {
  await act(async () => {
    fireEvent.keyDown(button, { key: ' ' });
  });
  await waitFor(() => expect(button).toHaveAttribute('aria-pressed', 'true'));
  await act(async () => {
    fireEvent.keyUp(button, { key: ' ' });
  });
}

describe('P12-B3 voice bridge readers', () => {
  it('reads main’s status field by field', () => {
    expect(readVoiceStatus(STATUS)).toEqual(STATUS);
    const bad = [
      null,
      { ...STATUS, extra: 1 },
      { ...STATUS, ready: 'yes' },
      { ...STATUS, setting: { ...STATUS.setting, model: 'other' } },
      { ...STATUS, setting: { ...STATUS.setting, language: 'fr' } },
      { ...STATUS, models: [{ ...STATUS.models[0], bytes: -1 }] },
      { ...STATUS, models: [STATUS.models[0], STATUS.models[0]] },
      { ...STATUS, download: { model: 'whisper-turbo', state: 'done', receivedBytes: 0, totalBytes: 0, error: null } },
      { ...STATUS, download: { model: 'whisper-turbo', state: 'failed', receivedBytes: 0, totalBytes: 0, error: 'other' } },
    ];
    for (const b of bad) expect(readVoiceStatus(b)).toBeNull();
  });

  it('puts the words after what is typed, with one space', () => {
    expect(withTranscript('', ' hello ')).toBe('hello');
    expect(withTranscript('Book', 'a table')).toBe('Book a table');
    expect(withTranscript('Book ', 'a table')).toBe('Book a table');
    expect(withTranscript('Book', '   ')).toBe('Book');
  });

  it('refuses an answer longer than the text box allows', async () => {
    const bridge = {
      invoke: () => Promise.resolve({ ok: true, data: { text: 'x'.repeat(4001) } }),
    } as unknown as MajarraBridge;
    expect(await transcribe(bridge, new Float32Array(VOICE_SAMPLE_RATE))).toEqual({ ok: false, code: 'BAD_RESPONSE' });
  });
});

describe('P12-B3 recording', () => {
  it('asks for sound only, closes the microphone on stop, and gives 16 kHz samples', async () => {
    const { deps, stop, constraints } = fakeCapture(VOICE_SAMPLE_RATE * 2);
    const recording = await startRecording(deps);
    const samples = await recording.stop();
    expect(samples?.length).toBe(VOICE_SAMPLE_RATE * 2);
    expect(stop).toHaveBeenCalled();
    expect(constraints[0]?.video).toBe(false);
    expect(constraints[0]?.audio).toBeTruthy();
    expect(await recording.stop()).toBeNull();
  });

  it('cuts at 30 seconds and averages two channels', () => {
    const left = new Float32Array(VOICE_SAMPLE_RATE * 40).fill(1);
    const right = new Float32Array(VOICE_SAMPLE_RATE * 40).fill(0);
    const audio = { length: left.length, numberOfChannels: 2, getChannelData: (c: number) => (c === 0 ? left : right) } as unknown as AudioBuffer;
    const out = monoSamples(audio);
    expect(out.length).toBe(VOICE_SAMPLE_RATE * 30);
    expect(out[0]).toBe(0.5);
  });

  it('gives nothing when nothing was recorded, and cancel closes the microphone', async () => {
    const empty = fakeCapture(VOICE_SAMPLE_RATE, { empty: true });
    expect(await (await startRecording(empty.deps)).stop()).toBeNull();
    const other = fakeCapture();
    (await startRecording(other.deps)).cancel();
    expect(other.stop).toHaveBeenCalled();
  });
});

describe('P12-B3 mic button', () => {
  it('stays hidden until voice is ready', async () => {
    const { channels } = renderMic({});
    await waitFor(() => expect(channels()).toContain('voice.status'));
    expect(screen.queryByRole('button', { name: en.voiceHold })).toBeNull();
  });

  it('puts what was heard in the text box and never sends it', async () => {
    const { mock, onText, channels } = renderMic({ voice: { ready: true, transcript: 'Book a table for two' } });
    await hold(await screen.findByRole('button', { name: en.voiceHold }));
    await waitFor(() => expect(onText).toHaveBeenCalledWith('Book a table for two'));
    expect(mock.voiceTranscribes).toEqual([VOICE_SAMPLE_RATE]);
    expect(channels().filter((c) => c === 'thread.send' || c === 'askBar.ask')).toEqual([]);
  });

  it('says so when nothing was heard, and does not call main', async () => {
    const { mock, onText } = renderMic({ voice: { ready: true } }, fakeCapture(100).deps);
    await hold(await screen.findByRole('button', { name: en.voiceHold }));
    expect(await screen.findByText(en.voiceNoSpeech)).toBeInTheDocument();
    expect(onText).not.toHaveBeenCalled();
    expect(mock.voiceTranscribes).toEqual([]);
  });

  it('says so when the microphone is refused', async () => {
    renderMic({ voice: { ready: true } }, fakeCapture(VOICE_SAMPLE_RATE, { deny: true }).deps);
    const button = await screen.findByRole('button', { name: en.voiceHold });
    await act(async () => {
      fireEvent.keyDown(button, { key: 'Enter' });
    });
    expect(await screen.findByText(en.voiceMicBlocked)).toBeInTheDocument();
  });

  it('says so when main could not turn the sound into text', async () => {
    const { onText } = renderMic({ voice: { ready: true }, fail: { 'voice.transcribe': 'VOICE_FAILED' } });
    await hold(await screen.findByRole('button', { name: en.voiceHold }));
    expect(await screen.findByText(en.voiceFailed)).toBeInTheDocument();
    expect(onText).not.toHaveBeenCalled();
  });

  it('shows in Arabic', async () => {
    renderMic({ voice: { ready: true } }, fakeCapture().deps, 'ar');
    expect(await screen.findByRole('button', { name: ar.voiceHold })).toBeInTheDocument();
  });
});

const renderSection = (opts: MockBridgeOptions = {}, locale: 'en' | 'ar' = 'en') => {
  const mock: MockBridge = createMockBridge(opts);
  const { bridge, channels } = logged(mock);
  render(
    <I18nProvider locale={locale}>
      <VoiceSection bridge={bridge} />
    </I18nProvider>,
  );
  return { mock, user: userEvent.setup(), channels: () => channels };
};

describe('P12-B3 voice settings', () => {
  it('asks with the size before it downloads, and is ready after', async () => {
    const { mock, user } = renderSection();
    await user.click(await screen.findByRole('checkbox', { name: en.voiceLabel }));
    expect(screen.getByText(en.voiceNeedsModelHint)).toBeInTheDocument();
    const downloads = screen.getAllByRole('button', { name: en.voiceDownload });
    await user.click(downloads[0] as HTMLElement);
    expect(mock.voiceDownloads).toEqual([]);
    expect(screen.getByText('Download Whisper turbo? It takes 1 GB on this PC and is downloaded once.')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: en.voiceDownload })[0] as HTMLElement);
    await waitFor(() => expect(mock.voiceDownloads).toEqual(['whisper-turbo']));
    expect(await screen.findByText(en.voiceReadyHint)).toBeInTheDocument();
  });

  it('cancel leaves the model not downloaded', async () => {
    const { mock, user } = renderSection();
    await user.click((await screen.findAllByRole('button', { name: en.voiceDownload }))[0] as HTMLElement);
    await user.click(screen.getByRole('button', { name: en.voiceCancel }));
    expect(mock.voiceDownloads).toEqual([]);
  });

  it('says a model is not available yet and offers no download for it', async () => {
    renderSection({ voice: { unavailable: ['whisper-turbo', 'cohere-transcribe', 'whisper-small'] } });
    expect((await screen.findAllByText(en.voiceNotAvailable)).length).toBe(3);
    expect(screen.queryByRole('button', { name: en.voiceDownload })).toBeNull();
  });

  it('asks for the language only for the model that needs it', async () => {
    const { user } = renderSection();
    await screen.findByRole('checkbox', { name: en.voiceLabel });
    expect(screen.queryByRole('combobox', { name: en.voiceLanguageLabel })).toBeNull();
    await user.click(screen.getByRole('radio', { name: new RegExp(en.voiceModelCohere) }));
    expect(await screen.findByRole('combobox', { name: en.voiceLanguageLabel })).toBeInTheDocument();
  });

  it('says so when this build has no speech engine', async () => {
    renderSection({ voice: { engine: false } });
    expect(await screen.findByText(en.voiceNoEngine)).toBeInTheDocument();
  });

  it('shows in Arabic, with Western digits', async () => {
    renderSection({}, 'ar');
    expect(await screen.findByRole('checkbox', { name: ar.voiceLabel })).toBeInTheDocument();
    expect(voiceSize(1_040_000_000, 'ar')).toMatch(/[0-9]/);
    expect(voiceSize(1_040_000_000, 'ar')).not.toMatch(/[٠-٩]/);
  });

  it('stays out of the way when main has no voice', async () => {
    const { channels } = renderSection({ fail: { 'voice.status': 'NOT_IMPLEMENTED' } });
    await waitFor(() => expect(channels()).toContain('voice.status'));
    expect(screen.queryByRole('checkbox', { name: en.voiceLabel })).toBeNull();
  });
});
