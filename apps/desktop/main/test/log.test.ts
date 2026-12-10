import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createFileLogger } from '../src/log.js';

describe('createFileLogger', () => {
  it('appends one JSON line per entry with a timestamp, creating the folder', () => {
    const dir = path.join(mkdtempSync(path.join(tmpdir(), 'mj-log-')), 'logs');
    const file = path.join(dir, 'main.log');
    const log = createFileLogger(file, () => new Date('2026-12-10T06:00:00.000Z'));
    log({ event: 'a', n: 1 });
    log({ event: 'b' });
    const lines = readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as unknown);
    expect(lines).toEqual([
      { ts: '2026-12-10T06:00:00.000Z', event: 'a', n: 1 },
      { ts: '2026-12-10T06:00:00.000Z', event: 'b' },
    ]);
  });

  it('never throws when the file cannot be written', () => {
    const blocker = path.join(mkdtempSync(path.join(tmpdir(), 'mj-log-')), 'f');
    writeFileSync(blocker, 'x');
    const log = createFileLogger(path.join(blocker, 'x', 'main.log'));
    expect(() => log({ event: 'x' })).not.toThrow();
  });
});
