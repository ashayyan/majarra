import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MajarraBridge } from '../src/bridge';
import en from '../src/i18n/en.json';
import { endHeld } from '../src/keymap/escapeOrder';
import { createMockBridge } from '../src/mockBridge';
import { ReadAloudSection } from '../src/settings/ReadAloudSection';
import type { CaptureDeps } from '../src/voice/capture';
import { MicButton } from '../src/voice/MicButton';
import { stopReading } from '../src/voice/readAloud';
import { ReadAloudButton } from '../src/voice/ReadAloudButton';
import { speakable } from '../src/voice/speakable';

interface Said {
  text: string;
  rate: number;
  voice: { name: string } | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
}

const ZIRA = { name: 'Zira', lang: 'en-US', localService: true, default: true, voiceURI: 'zira' };
const DAVID = { name: 'David', lang: 'en-US', localService: true, default: false, voiceURI: 'david' };
const CLOUD = { name: 'Aria Online', lang: 'en-US', localService: false, default: false, voiceURI: 'aria' };

/** A stand-in for the system's voices: it says one utterance at a time, and only when told to go on. */
class FakeSpeech extends EventTarget {
  voices: unknown[] = [];
  said: Said[] = [];
  cancel = vi.fn(() => {
    const now = this.said.at(-1);
    // Chromium tells of it later, once another reply may already be read.
    if (now) queueMicrotask(() => now.onerror?.({ error: 'interrupted' }));
  });
  getVoices = () => this.voices;
  speak = (u: Said) => void this.said.push(u);
  next = () => this.said.at(-1)?.onend?.();
}

let speech: FakeSpeech;
/** What tells the reader that its chat is gone or covered, and that a new turn began. */
let sizes: ((entries: { contentRect: { width: number } }[]) => void)[] = [];

beforeEach(() => {
  speech = new FakeSpeech();
  speech.voices = [CLOUD, ZIRA, DAVID];
  sizes = [];
  vi.stubGlobal('speechSynthesis', speech);
  vi.stubGlobal('SpeechSynthesisUtterance', class { rate = 1; voice = null; onend = null; onerror = null; constructor(readonly text: string) {} });
  vi.stubGlobal('ResizeObserver', class { constructor(tell: (typeof sizes)[number]) { sizes.push(tell); } observe() {} disconnect() {} });
});
afterEach(() => {
  act(() => stopReading());
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window, 'majarra');
});

const said = () => speech.said.map((u) => u.text);
const reader = (name: string = en.modelReadAloud) => screen.getByRole('button', { name });

describe('what is read of a reply', () => {
  it('code is not read, nor tables, link addresses and page numbers', () => {
    const reply = [
      '## Prices',
      'Boxes got **dearer** [2] in [May](https://example.com/may).',
      '```js\nsecret()\n```',
      '| a | b |\n|---|---|\n| one | two |',
      '- Order now. Press `Save`.',
      '> She said yes.',
      'More at https://www.example.org/a/b?c=1.',
    ].join('\n\n');
    expect(speakable(reply)).toEqual(['Prices.', 'Boxes got dearer in May.', 'Order now.', 'Press Save.', 'She said yes.', 'More at example.org.']);
  });

  it('is cut at sentences, each under 200 characters, and no word is lost', () => {
    const long = `${'A long walk by the sea with the dog and the children, '.repeat(9)}then home.`;
    const parts = speakable(`Short one. ${long}`);
    expect(parts[0]).toBe('Short one.');
    expect(parts.length).toBeGreaterThan(3);
    for (const part of parts) expect(part.length).toBeLessThan(200);
    expect(parts.slice(1).join(' ')).toBe(long);
    const word = 'x'.repeat(450);
    expect(speakable(word).join('')).toBe(`${word}.`);
    for (const part of speakable(word)) expect(part.length).toBeLessThan(200);
  });

  it('leaves out signs nobody says', () => {
    expect(speakable('Done 🎉 *now* ✅\n\n***')).toEqual(['Done now.']);
    expect(speakable('```\nonly()\n```')).toEqual([]);
  });
});

describe('Read aloud on a reply', () => {
  it('reads sentence after sentence with a voice of this PC, then stands ready again', async () => {
    render(<ReadAloudButton text="One. Two." />);
    await userEvent.click(reader());
    expect(said()).toEqual(['One.']);
    expect(speech.said[0]?.voice).toMatchObject({ name: 'Zira' });
    expect(reader(en.modelReadStop)).toHaveAttribute('aria-pressed', 'true');
    act(() => speech.next());
    expect(said()).toEqual(['One.', 'Two.']);
    act(() => speech.next());
    expect(reader()).toHaveAttribute('aria-pressed', 'false');
    expect(endHeld()).toBe(false);
  });

  it('starting one stops the other', async () => {
    render(<><ReadAloudButton text="First." /><ReadAloudButton text="Second." /></>);
    const [first, second] = screen.getAllByRole('button');
    await userEvent.click(first as HTMLElement);
    await userEvent.click(second as HTMLElement);
    expect(speech.cancel).toHaveBeenCalled();
    expect(first).toHaveAttribute('aria-pressed', 'false');
    expect(second).toHaveAttribute('aria-pressed', 'true');
    expect(said()).toEqual(['First.', 'Second.']);
  });

  it('a second press and Escape stop it', async () => {
    render(<ReadAloudButton text="One. Two." />);
    await userEvent.click(reader());
    await userEvent.click(reader(en.modelReadStop));
    expect(reader()).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(reader());
    act(() => void expect(endHeld()).toBe(true));
    expect(reader()).toHaveAttribute('aria-pressed', 'false');
    expect(endHeld()).toBe(false);
    act(() => speech.next());
    expect(said()).toEqual(['One.', 'One.']);
  });

  it('dictation stops it', async () => {
    const capture: CaptureDeps = { getUserMedia: () => Promise.reject(new Error('no')), createRecorder: () => { throw new Error('no'); }, decode: () => Promise.reject(new Error('no')) };
    render(<><ReadAloudButton text="One. Two." /><MicButton bridge={createMockBridge({ voice: { ready: true } })} onText={() => {}} capture={capture} /></>);
    await userEvent.click(reader());
    fireEvent.keyDown(await screen.findByRole('button', { name: en.voiceHold }), { key: ' ' });
    await waitFor(() => expect(reader()).toHaveAttribute('aria-pressed', 'false'));
    expect(speech.cancel).toHaveBeenCalled();
  });

  it('leaving the chat stops it, and a row that scrolls out of sight does not', async () => {
    const chat = (row: boolean) => <section className="chat">{row && <ReadAloudButton text="One. Two." />}</section>;
    const view = render(chat(true));
    await userEvent.click(reader());
    view.rerender(chat(false));
    view.rerender(chat(true));
    expect(reader(en.modelReadStop)).toBeInTheDocument();
    act(() => sizes.at(-1)?.([{ contentRect: { width: 700 } }]));
    expect(reader(en.modelReadStop)).toBeInTheDocument();
    act(() => sizes.at(-1)?.([{ contentRect: { width: 0 } }]));
    expect(reader()).toHaveAttribute('aria-pressed', 'false');
  });

  it('a new turn in the chat stops it', async () => {
    const view = render(<section className="chat" aria-busy="false"><ReadAloudButton text="One. Two." /></section>);
    await userEvent.click(reader());
    view.rerender(<section className="chat" aria-busy="true"><ReadAloudButton text="One. Two." /></section>);
    await waitFor(() => expect(reader()).toHaveAttribute('aria-pressed', 'false'));
  });

  it('no voices hides the button, until this PC has one', async () => {
    speech.voices = [CLOUD];
    render(<ReadAloudButton text="One." />);
    act(() => void speech.dispatchEvent(new Event('voiceschanged')));
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    speech.voices = [CLOUD, ZIRA];
    act(() => void speech.dispatchEvent(new Event('voiceschanged')));
    expect(reader()).toBeInTheDocument();
  });

  it('a reply of code alone has no button', () => {
    render(<ReadAloudButton text={'```\nx\n```'} />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('uses the voice and speed the person set', async () => {
    const bridge = createMockBridge();
    await bridge.invoke('settings.setReadAloud', { voice: 'David', rate: 1.5 });
    Object.defineProperty(window, 'majarra', { value: bridge, configurable: true });
    render(<ReadAloudButton text="One." />);
    await userEvent.click(reader());
    await waitFor(() => expect(speech.said[0]).toMatchObject({ rate: 1.5, voice: { name: 'David' } }));
  });

  it('says so when the voice fails', async () => {
    render(<ReadAloudButton text="One." />);
    await userEvent.click(reader());
    act(() => speech.said[0]?.onerror?.({ error: 'synthesis-failed' }));
    expect(reader()).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('alert')).toHaveTextContent(en.modelReadFailed);
  });
});

describe('Settings: Read aloud', () => {
  const open = async (bridge: MajarraBridge = createMockBridge()) => {
    render(<ReadAloudSection bridge={bridge} />);
    return within(await screen.findByRole('region', { name: en.modelReadTitle }));
  };

  it('online voices are not offered', async () => {
    const section = await open();
    const list = await section.findByRole('combobox', { name: en.modelReadVoice });
    expect(within(list).getAllByRole('option').map((o) => o.textContent)).toEqual([en.modelReadVoiceAuto, 'David', 'Zira']);
  });

  it('keeps the voice and the speed, and reads a line with them', async () => {
    const bridge = createMockBridge();
    const section = await open(bridge);
    await userEvent.selectOptions(await section.findByRole('combobox', { name: en.modelReadVoice }), 'David');
    await userEvent.selectOptions(section.getByRole('combobox', { name: en.modelReadSpeed }), '1.5');
    await waitFor(async () => expect(await bridge.invoke('settings.getReadAloud', {})).toMatchObject({ data: { voice: 'David', rate: 1.5 } }));
    await userEvent.click(section.getByRole('button', { name: en.modelReadTry }));
    expect(speech.said[0]).toMatchObject({ text: en.modelReadSample, rate: 1.5, voice: { name: 'David' } });
    await userEvent.click(section.getByRole('button', { name: en.modelReadStop }));
    expect(section.getByRole('button', { name: en.modelReadTry })).toBeInTheDocument();
  });

  it('no voices: Settings says why and what to do', async () => {
    speech.voices = [CLOUD];
    const section = await open();
    expect(await section.findByText(en.modelReadNoVoices)).toBeInTheDocument();
    expect(section.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('a voice that is gone from this PC is said, not hidden', async () => {
    const bridge = createMockBridge();
    await bridge.invoke('settings.setReadAloud', { voice: 'Hazel', rate: 1 });
    const section = await open(bridge);
    expect(await section.findByRole('option', { name: en.modelReadVoiceGone.replace('{name}', 'Hazel') })).toBeInTheDocument();
  });

  it('a change that is not saved goes back and says so', async () => {
    const mock = createMockBridge();
    const bridge: MajarraBridge = { ...mock, channels: mock.channels, invoke: (channel, payload) => (channel === 'settings.setReadAloud' ? Promise.resolve({ ok: false, error: { code: 'INTERNAL', message: '' } }) : mock.invoke(channel, payload)) as never };
    const section = await open(bridge);
    const speed = await section.findByRole('combobox', { name: en.modelReadSpeed });
    await userEvent.selectOptions(speed, '2');
    expect(await section.findByRole('alert')).toHaveTextContent(en.modelSaveFailed);
    expect(speed).toHaveValue('1');
  });
});
