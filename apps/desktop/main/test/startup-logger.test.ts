import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createStartupLogger } from '../src/log.js';

describe('createStartupLogger', () => {
  it('writes main.log inside the logs folder it is given', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'mj-slog-'));
    const log = createStartupLogger(() => dir);
    log({ event: 'hello' });
    expect(readFileSync(path.join(dir, 'main.log'), 'utf8')).toContain('"event":"hello"');
  });

  it('falls back to a no-op logger when the logs path lookup throws', () => {
    const getLogsDir = (): string => {
      throw new Error("Failed to get 'logs' path");
    };
    let log: ReturnType<typeof createStartupLogger> | undefined;
    expect(() => {
      log = createStartupLogger(getLogsDir);
    }).not.toThrow();
    expect(typeof log).toBe('function');
    expect(() => log?.({ event: 'renderer-load-failed' })).not.toThrow();
  });
});
