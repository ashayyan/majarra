import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { rendererEntryExists } from '../src/load-failure.js';

describe('rendererEntryExists', () => {
  it('is true when index.html is a file in the root', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'mj-r-'));
    writeFileSync(path.join(root, 'index.html'), '<!doctype html>');
    expect(await rendererEntryExists(root)).toBe(true);
  });

  it('is false when the root is missing', async () => {
    expect(await rendererEntryExists(path.join(tmpdir(), `mj-missing-${Date.now()}`))).toBe(false);
  });

  it('is false when index.html is a directory', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'mj-r-'));
    mkdirSync(path.join(root, 'index.html'));
    expect(await rendererEntryExists(root)).toBe(false);
  });
});
