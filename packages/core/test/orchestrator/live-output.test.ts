/** A running command's output for the window: whole lines, masked, at most the newest 4,000 characters at a time. */
import { beforeEach, describe, expect, it } from 'vitest';
import { LIVE_FRAME_MS, LIVE_HELD_MAX, LiveOutput } from '../../src/orchestrator/live-output.js';
import { createRedactor } from '../../src/secrets/redact.js';

let sent: [string, string][];
let timers: Map<number, () => void>;
let output: LiveOutput;
const tick = (): void => {
  const due = [...timers.values()];
  timers.clear();
  for (const run of due) run();
};
const text = (id = 'a'): string => sent.filter(([tool]) => tool === id).map(([, chunk]) => chunk).join('');

beforeEach(() => {
  sent = [];
  timers = new Map();
  let next = 0;
  output = new LiveOutput({
    redactor: createRedactor(() => ['hunter2-vault-value']),
    send: (id, chunk) => sent.push([id, chunk]),
    timers: {
      set: (fn, ms) => {
        expect(ms).toBe(LIVE_FRAME_MS);
        timers.set((next += 1), fn);
        return next;
      },
      clear: (handle) => timers.delete(handle as number),
    },
  });
});

describe('LiveOutput', () => {
  it('sends whole lines once a frame, and what is left when the command ends', () => {
    output.add('a', 'one\ntw');
    output.add('a', 'o\nthr');
    expect(sent).toEqual([]);
    tick();
    expect(sent).toEqual([['a', 'one\ntwo\n']]);
    output.end('a');
    expect(text()).toBe('one\ntwo\nthr');
    tick();
    expect(sent).toHaveLength(2);
  });

  it('keeps two commands apart', () => {
    output.add('a', 'left\n');
    output.add('b', 'right\n');
    tick();
    expect(text('a')).toBe('left\n');
    expect(text('b')).toBe('right\n');
  });

  it.each([
    ['a token', 'key ghp_abcdefghijklmnop', 'qrstuvwxyz0123456789 end\n', 'ghp_', 'end'],
    ['a value from the vault', 'say hunter2-', 'vault-value end\n', 'hunter2', 'end'],
    ['a named password', 'DB_PASSWORD=corr', 'ecthorse end\n', 'corr', 'end'],
  ])('masks %s that is split over two pieces', (_, first, second, secret, kept) => {
    output.add('a', first);
    tick();
    output.add('a', second);
    tick();
    output.close();
    expect(text()).toContain('‹secret:');
    expect(text()).toContain(kept);
    expect(text()).not.toContain(secret);
  });

  it('holds a private key back until its last line, however the lines come', () => {
    output.add('a', 'before\n-----BEGIN PRIVATE KEY-----\nMIIabc\n');
    tick();
    output.add('a', 'MIIdef\n');
    tick();
    expect(text()).toBe('before\n');
    output.add('a', '-----END PRIVATE KEY-----\nafter\n');
    tick();
    expect(text()).toBe('before\n‹secret:private-key›\nafter\n');
  });

  it('a key that never ends shows nothing of itself, also when it is longer than what is held', () => {
    output.add('a', '-----BEGIN PRIVATE KEY-----\n');
    for (let i = 0; i < 20; i += 1) {
      output.add('a', `${'M'.repeat(LIVE_HELD_MAX / 10)}\n`);
      tick();
    }
    output.close();
    expect(text()).not.toContain('MMMM');
  });

  it('leaves out a line that is too long to hold, and goes on after it', () => {
    output.add('a', 'x'.repeat(LIVE_HELD_MAX));
    output.add('a', 'xx');
    tick();
    output.add('a', 'x tail\nnext\n');
    tick();
    expect(text()).toBe('…\nnext\n');
  });

  it('a progress line that writes over itself is shown', () => {
    output.add('a', '10%\r20%\r');
    tick();
    expect(text()).toBe('10%\r20%\r');
  });

  it('sends only the newest 4,000 characters of a frame, never half a letter', () => {
    output.add('a', `${'old\n'.repeat(3_000)}${'😀'.repeat(1_999)}abc\n`);
    tick();
    expect(sent).toHaveLength(1);
    const [, chunk] = sent[0] as [string, string];
    expect(chunk.length).toBeLessThanOrEqual(4_000);
    expect(chunk).toMatch(/^😀/u);
    expect(chunk.endsWith('abc\n')).toBe(true);
  });

  it('is silent once it is closed', () => {
    output.close();
    output.add('a', 'late\n');
    tick();
    output.end('a');
    expect(sent).toEqual([]);
  });
});
