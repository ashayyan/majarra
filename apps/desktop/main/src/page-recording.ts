import {
  RECORDED_ACTIONS,
  RECORDER_DRAIN_SCRIPT,
  RECORDER_PAGE_SCRIPT,
  RECORDER_STOP_SCRIPT,
  type RawRecordedEvent,
  type Recording,
  type WorkflowRecorder,
} from '@majarra/core';
import { BOT_WORLD_ID, type BotContentsLike } from './bot-browser-view.js';
import type { Logger } from './log.js';

/**
 * P12-S1: record what the person does in Majarra's browser while they hold control. A script in
 * the page's own isolated world notes clicks, typed text and Enter; main takes those notes every
 * half second and hands them to the recorder, which checks every field again and never keeps a
 * password, card or one-time code. The page script is put back after each new page loads. Only
 * counts are logged.
 */

export const PAGE_RECORDING_EVERY_MS = 500;

type PageContents = Pick<BotContentsLike, 'executeJavaScriptInIsolatedWorld' | 'getURL' | 'isDestroyed'>;

export interface PageRecordingDeps {
  /** The bots' page now, or null when the browser is closed. */
  readonly contents: () => PageContents | null;
  readonly recorder: WorkflowRecorder;
  readonly log?: Logger;
  readonly every?: number;
  readonly setInterval?: (run: () => void, ms: number) => { unref?: () => void };
  readonly clearInterval?: (timer: unknown) => void;
}

export interface PageRecording {
  readonly recording: boolean;
  start(): void;
  /** Take what is left on the page and hand back the recording. */
  stop(): Promise<Recording>;
  /** One look at the page; the timer calls this. */
  tick(): Promise<void>;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/** The page's notes are untrusted: only known fields of the right type pass. */
export function pageEvent(raw: unknown): RawRecordedEvent | null {
  if (!isRecord(raw) || !(RECORDED_ACTIONS as readonly unknown[]).includes(raw.action) || typeof raw.url !== 'string') return null;
  const t = isRecord(raw.target) ? raw.target : null;
  const target = t
    ? Object.fromEntries(
        (['tag', 'type', 'autocomplete', 'name', 'id', 'label', 'placeholder', 'role', 'text'] as const)
          .map((k) => [k, str(t[k])] as const)
          .filter(([, v]) => v !== undefined),
      )
    : undefined;
  const value = str(raw.value);
  const key = str(raw.key);
  return {
    source: 'browser',
    action: raw.action as RawRecordedEvent['action'],
    url: raw.url,
    ...(target && { target }),
    ...(value !== undefined && { value }),
    ...(key !== undefined && { key }),
  };
}

export function createPageRecording(deps: PageRecordingDeps): PageRecording {
  let timer: unknown = null;
  let lastUrl: string | null = null;
  let busy = false;
  const page = (): PageContents | null => {
    const c = deps.contents();
    return c && !c.isDestroyed() ? c : null;
  };
  const run = async (c: PageContents, code: string): Promise<unknown> => {
    try {
      return await c.executeJavaScriptInIsolatedWorld(BOT_WORLD_ID, [{ code }]);
    } catch {
      return null;
    }
  };
  const take = async (c: PageContents): Promise<void> => {
    const notes = await run(c, RECORDER_DRAIN_SCRIPT);
    if (!Array.isArray(notes)) return;
    for (const note of notes) {
      const event = pageEvent(note);
      if (event) deps.recorder.add(event);
    }
  };
  const tick = async (): Promise<void> => {
    if (!deps.recorder.recording || busy) return;
    const c = page();
    if (!c) return;
    busy = true;
    try {
      const url = c.getURL();
      if (url !== lastUrl) {
        lastUrl = url;
        deps.recorder.add({ source: 'browser', action: 'open', url });
      }
      await take(c);
      // A new page has lost the script; putting it back on the same page does nothing.
      await run(c, RECORDER_PAGE_SCRIPT);
    } finally {
      busy = false;
    }
  };
  return {
    get recording() {
      return deps.recorder.recording;
    },
    start() {
      deps.recorder.start();
      lastUrl = null;
      void tick();
      if (timer === null) {
        const t = (deps.setInterval ?? setInterval)(() => void tick(), deps.every ?? PAGE_RECORDING_EVERY_MS);
        t.unref?.();
        timer = t;
      }
      deps.log?.({ event: 'recording-started' });
    },
    async stop() {
      if (timer !== null) (deps.clearInterval ?? ((x: unknown) => clearInterval(x as NodeJS.Timeout)))(timer);
      timer = null;
      const c = page();
      if (c && deps.recorder.recording) {
        await take(c);
        await run(c, RECORDER_STOP_SCRIPT);
      }
      const recording = deps.recorder.stop();
      deps.log?.({ event: 'recording-stopped', steps: recording.steps.length, secret: recording.steps.filter((s) => s.secret !== null).length });
      return recording;
    },
    tick,
  };
}
