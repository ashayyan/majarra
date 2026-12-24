import { describe, expect, it } from 'vitest';
import type { MessageBoxOptions } from 'electron';
import { LOOK } from '../src/look.js';
import { COPY_WINDOW_FROM_BYTES, COPY_WINDOW_HTML, createStartQuestions } from '../src/start-questions.js';

function setup(response = 0) {
  const boxes: MessageBoxOptions[] = [];
  const seen: string[] = [];
  const ask = createStartQuestions({
    folder: 'C:\\Users\\Sam $& Co\\majarra',
    showMessageBox: (options) => (boxes.push(options), Promise.resolve({ response })),
    openWindow: () => {
      seen.push('open');
      return { setPart: (part) => void seen.push(String(part)), close: () => void seen.push('close') };
    },
  });
  return { ask, boxes, seen };
}

describe('what main asks before there is a window', () => {
  it('no copy could be made: Quit is what Enter and Esc do', async () => {
    const { ask, boxes } = setup();
    expect(await ask.copyFailed({ kind: 'failed', why: 'disk_full', needBytes: 1.2e9 })).toBe('quit');
    expect(boxes[0]).toMatchObject({ buttons: ['Quit', 'Update without a copy'], defaultId: 0, cancelId: 0 });
    expect(boxes[0]?.message).toBe('Majarra needs 1200 MB of free space to keep a copy of your data before it updates it.');
    expect(await setup(1).ask.copyFailed({ kind: 'failed', why: 'other', needBytes: 0 })).toBe('go_on');
  });

  it('names the folder to save by hand, as it is', async () => {
    const { ask, boxes } = setup();
    await ask.copyFailed({ kind: 'failed', why: 'other', needBytes: 0 });
    await ask.failed();
    expect(boxes[0]?.detail).toContain('C:\\Users\\Sam $& Co\\majarra');
    expect(boxes[1]?.detail).toContain('C:\\Users\\Sam $& Co\\majarra');
  });

  it('a newer Majarra used the data: Esc quits', async () => {
    const copy = { file: 'x', version: 58, at: new Date(2026, 10, 2, 8, 5) };
    const { ask, boxes } = setup();
    expect(await ask.tooNew(copy)).toBe('open');
    expect(boxes[0]).toMatchObject({ buttons: ['Open the copy', 'Quit'], cancelId: 1 });
    expect(boxes[0]?.message).toContain('November 2, 2026');
    expect(await setup(1).ask.tooNew(copy)).toBe('quit');
    const none = setup();
    expect(await none.ask.tooNew(null)).toBe('quit');
    expect(none.boxes[0]?.buttons).toEqual(['Quit']);
  });

  it('shows a window for a large database only, and takes it away before a question', async () => {
    const small = setup();
    small.ask.copying(0, COPY_WINDOW_FROM_BYTES - 1);
    small.ask.copying(1, COPY_WINDOW_FROM_BYTES - 1);
    small.ask.copying(null, 0);
    expect(small.seen).toEqual([]);
    const large = setup();
    large.ask.copying(0, COPY_WINDOW_FROM_BYTES);
    large.ask.copying(0.5, COPY_WINDOW_FROM_BYTES);
    await large.ask.copyFailed({ kind: 'failed', why: 'disk_full', needBytes: 1 });
    large.ask.copying(null, 0);
    expect(large.seen).toEqual(['open', '0', '0.5', 'close']);
  });

  it('the window looks like the app and can load nothing', () => {
    expect(COPY_WINDOW_HTML).toContain(LOOK.bg);
    expect(COPY_WINDOW_HTML).toContain("default-src 'none'");
    expect(COPY_WINDOW_HTML).toContain('This can take a few minutes');
  });
});
