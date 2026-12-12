import { describe, expect, it, vi } from 'vitest';
import { RECORDER_DRAIN_SCRIPT, RECORDER_PAGE_SCRIPT, RECORDER_STOP_SCRIPT, WorkflowRecorder } from '@majarra/core';
import { createPageRecording, pageEvent } from '../src/page-recording.js';
import { createDefaultHandlers, NotImplementedError } from '../src/handlers.js';
import { BOT_WORLD_ID } from '../src/bot-browser-view.js';

/** P12-S1: recording the person's steps in Majarra's browser. */
function fakeContents(notes: unknown[][]) {
  let url = 'https://shop.example.com/cart?s=1';
  const ran: string[] = [];
  const contents = {
    getURL: () => url,
    isDestroyed: () => false,
    executeJavaScriptInIsolatedWorld: vi.fn(async (world: number, scripts: { code: string }[]) => {
      expect(world).toBe(BOT_WORLD_ID);
      const code = scripts[0]?.code ?? '';
      ran.push(code === RECORDER_DRAIN_SCRIPT ? 'drain' : code === RECORDER_PAGE_SCRIPT ? 'page' : code === RECORDER_STOP_SCRIPT ? 'stop' : 'other');
      return code === RECORDER_DRAIN_SCRIPT ? (notes.shift() ?? []) : true;
    }),
  };
  return { contents, ran, go: (u: string) => (url = u) };
}

describe('page recording (P12-S1)', () => {
  it('records pages opened and the page notes, puts the script back, and stops cleanly', async () => {
    const notes = [
      [{ action: 'click', url: 'https://shop.example.com/cart', target: { role: 'button', text: 'Check out' } }],
      [
        { action: 'type', url: 'https://shop.example.com/pay', target: { type: 'password', name: 'pw' }, value: 'hunter2' },
        { action: 'type', url: 'https://shop.example.com/pay', target: { label: 'Card number' }, value: '4111 1111 1111 1111' },
        { action: 'teleport', url: 'https://shop.example.com/pay' },
        'junk',
      ],
    ];
    const { contents, ran, go } = fakeContents(notes);
    const logs: unknown[] = [];
    const setInterval = vi.fn(() => ({ unref: () => undefined }));
    const clearInterval = vi.fn();
    const rec = createPageRecording({ contents: () => contents, recorder: new WorkflowRecorder(), setInterval, clearInterval, log: (e) => logs.push(e) });
    rec.start();
    expect(rec.recording).toBe(true);
    await new Promise((r) => setTimeout(r, 0));
    go('https://shop.example.com/pay');
    await rec.tick();
    const recording = await rec.stop();
    expect(clearInterval).toHaveBeenCalledTimes(1);
    expect(ran.at(-1)).toBe('stop');
    expect(ran.filter((r) => r === 'page').length).toBeGreaterThanOrEqual(2);
    expect(recording.steps.map((s) => [s.action, s.where, s.secret])).toEqual([
      ['open', 'https://shop.example.com/cart', null],
      ['click', 'https://shop.example.com/cart', null],
      ['open', 'https://shop.example.com/pay', null],
      ['type', 'https://shop.example.com/pay', 'password'],
      ['type', 'https://shop.example.com/pay', 'card-number'],
    ]);
    const all = JSON.stringify([recording, logs]);
    expect(all).not.toContain('hunter2');
    expect(all).not.toContain('4111');
    expect(logs).toContainEqual({ event: 'recording-stopped', steps: 5, secret: 2 });
    expect(rec.recording).toBe(false);
  });

  it('does nothing with no page or when not recording', async () => {
    const recorder = new WorkflowRecorder();
    const rec = createPageRecording({ contents: () => null, recorder, setInterval: () => ({}), clearInterval: () => undefined });
    await rec.tick();
    rec.start();
    await rec.tick();
    expect((await rec.stop()).steps).toEqual([]);
  });

  it('passes only known fields of a page note', () => {
    expect(pageEvent({ action: 'click', url: 'https://a.example/', target: { role: 'button', onclick: 'x', text: 5 } })).toEqual({
      source: 'browser',
      action: 'click',
      url: 'https://a.example/',
      target: { role: 'button' },
    });
    expect(pageEvent({ action: 'click' })).toBeNull();
    expect(pageEvent({ action: 'run', url: 'https://a.example/' })).toBeNull();
  });
});

describe('recording handlers (P12-S2)', () => {
  it('start records; stop hands back a draft skill and counts, and keeps nothing', async () => {
    const recorder = new WorkflowRecorder();
    const handlers = createDefaultHandlers({
      appVersion: '0.0.0',
      recording: {
        start: () => recorder.start(),
        stop: async () => {
          recorder.add({ source: 'browser', action: 'open', url: 'https://shop.example.com/' });
          recorder.add({ source: 'browser', action: 'type', url: 'https://shop.example.com/', target: { type: 'password', label: 'Password' }, value: 'hunter2' });
          return recorder.stop();
        },
      },
    });
    await expect(handlers['recording.start']({})).resolves.toEqual({ recording: true });
    const stopped = await handlers['recording.stop']({ title: 'Sign in to the shop' });
    expect(stopped).toMatchObject({ steps: 2, secret: 1, draft: { name: 'sign-in-to-the-shop' } });
    expect(JSON.stringify(stopped)).not.toContain('hunter2');
    expect(stopped.draft?.body).toContain('Ask me to type my password into "Password" myself. Never type it.');
    await expect(createDefaultHandlers({ appVersion: '0.0.0' })['recording.start']({})).rejects.toBeInstanceOf(NotImplementedError);
  });
});
