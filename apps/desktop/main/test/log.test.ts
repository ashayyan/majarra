import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createRedactor } from '@majarra/core';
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

  it('masks secrets in every entry before writing (P4-B3)', () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'mj-log-')), 'main.log');
    const vault = `vault-only/${'Qm9vbXNoYWth'}+value=`;
    const github = `ghp_${'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'}`;
    const log = createFileLogger(file, undefined, createRedactor(() => [vault]));
    log({ event: 'oops', detail: `git push https://${github}@github.com`, nested: { password: 'hunter2hunter2', note: vault } });
    const text = readFileSync(file, 'utf8');
    for (const secret of [vault, github, 'hunter2hunter2']) expect(text).not.toContain(secret);
    expect(JSON.parse(text)).toMatchObject({
      event: 'oops',
      detail: 'git push https://‹secret:github-token›@github.com',
      nested: { password: '‹secret:password›', note: '‹secret:vault›' },
    });
  });

  it('masks token shapes with no redactor given', () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'mj-log-')), 'main.log');
    createFileLogger(file)({ event: 'x', cmd: 'export GITHUB_TOKEN=abcdef0123456789' });
    expect(readFileSync(file, 'utf8')).not.toContain('abcdef0123456789');
  });
});
