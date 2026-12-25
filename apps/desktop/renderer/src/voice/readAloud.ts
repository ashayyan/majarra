import { useSyncExternalStore } from 'react';
import type { MajarraBridge } from '../bridge';
import { holdEscape } from '../keymap/escapeOrder';
import { getReadAloud, type ReadAloudSetting } from './api';

/**
 * Reads one text aloud at a time, with the system's own voices. A voice that works online is never
 * used: the words of a chat stay on this PC.
 */

interface Reading {
  /** What is read: a reply's own words, or a name for a line in Settings. */
  readonly key: string;
  stop(): void;
}

let reading: Reading | null = null;
let failed: string | null = null;
let voices: readonly SpeechSynthesisVoice[] = [];
/** Held here while it is said: Chromium forgets one that nothing holds, and then never says it ended. */
let saying: SpeechSynthesisUtterance | null = null;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listen) => listen());

function lookForVoices(): void {
  const found = window.speechSynthesis.getVoices().filter((v) => v.localService);
  if (found.length === voices.length && found.every((v, i) => v === voices[i])) return;
  voices = found;
  tell();
}

function subscribe(listen: () => void): () => void {
  if (listeners.size === 0 && 'speechSynthesis' in window) {
    window.speechSynthesis.addEventListener('voiceschanged', lookForVoices);
    lookForVoices();
  }
  listeners.add(listen);
  return () => {
    listeners.delete(listen);
    if (listeners.size === 0 && 'speechSynthesis' in window) window.speechSynthesis.removeEventListener('voiceschanged', lookForVoices);
  };
}

/** The voices on this PC; empty where it has none. They may come a moment after the app starts. */
export const useVoices = (): readonly SpeechSynthesisVoice[] => useSyncExternalStore(subscribe, () => voices);
export const useIsReading = (key: string): boolean => useSyncExternalStore(subscribe, () => reading?.key === key);
/** Whether the voice gave up on this text. */
export const useReadFailed = (key: string): boolean => useSyncExternalStore(subscribe, () => failed === key);

/** Ends what is being read, if anything is. */
export function stopReading(): void {
  reading?.stop();
}

const voiceFor = (name: string | null): SpeechSynthesisVoice | null => voices.find((v) => v.name === name) ?? voices.find((v) => v.default) ?? voices[0] ?? null;

/**
 * Reads `parts` one after another. `inside` is the chat they stand in: reading ends once it is
 * covered, gone, or a new turn begins there. A row that only scrolls out of sight does not end it.
 */
export function startReading(key: string, parts: readonly string[], setting: ReadAloudSetting | Promise<ReadAloudSetting>, inside?: Element | null): void {
  stopReading();
  let over = false;
  const chat = inside && watchChat(inside, () => own.stop());
  const own: Reading = {
    key,
    stop() {
      if (over) return;
      over = true;
      letGo();
      chat?.();
      saying = null;
      if (reading === own) reading = null;
      window.speechSynthesis.cancel();
      tell();
    },
  };
  const letGo = holdEscape('voice', () => own.stop());
  reading = own;
  failed = null;
  tell();

  const say = (at: number, { voice, rate }: ReadAloudSetting) => {
    const part = parts[at];
    if (over) return;
    if (part === undefined) return own.stop();
    const next = new SpeechSynthesisUtterance(part);
    next.voice = voiceFor(voice);
    next.rate = rate;
    next.onend = () => say(at + 1, { voice, rate });
    next.onerror = () => {
      if (over) return;
      failed = key;
      own.stop();
    };
    saying = next;
    window.speechSynthesis.speak(saying);
  };
  if (setting instanceof Promise) void setting.then((now) => say(0, now));
  else say(0, setting);
}

function watchChat(chat: Element, end: () => void): () => void {
  // An element that is hidden or taken off the page has no width left.
  const size = new ResizeObserver((entries) => {
    if (entries.at(-1)?.contentRect.width === 0) end();
  });
  size.observe(chat);
  const turn = new MutationObserver(() => {
    if (chat.getAttribute('aria-busy') === 'true') end();
  });
  turn.observe(chat, { attributeFilter: ['aria-busy'] });
  return () => {
    size.disconnect();
    turn.disconnect();
  };
}

const PLAIN: ReadAloudSetting = { voice: null, rate: 1 };
/** The person's voice and speed; the plain ones where they cannot be read. */
export async function readSetting(bridge: MajarraBridge | null): Promise<ReadAloudSetting> {
  const answer = bridge && (await getReadAloud(bridge));
  return answer?.ok ? answer.setting : PLAIN;
}
