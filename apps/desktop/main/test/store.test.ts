import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DB_FILE_NAME, openAppStore } from '../src/store.js';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'majarra-main-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('openAppStore', () => {
  it('creates the migrated database inside the per-user data folder', () => {
    const dir = tempDir();
    const store = openAppStore(dir);
    expect(existsSync(join(dir, DB_FILE_NAME))).toBe(true);
    const thread = store.threads.create({ title: 't' });
    store.close();

    const again = openAppStore(dir);
    expect(again.threads.list()).toEqual([thread]);
    // The orchestrator writes run and usage rows through the same connection.
    expect(again.db.prepare('SELECT COUNT(*) AS n FROM run').get()).toEqual({ n: 0 });
    again.close();
  });

  it('creates the data folder when it does not exist yet', () => {
    const dir = join(tempDir(), 'nested', 'Majarra');
    openAppStore(dir).close();
    expect(existsSync(join(dir, DB_FILE_NAME))).toBe(true);
  });

  it('fails loudly on a corrupt database file instead of starting empty', () => {
    const dir = tempDir();
    writeFileSync(join(dir, DB_FILE_NAME), 'this is not a sqlite file, just text padding'.repeat(200));
    expect(() => openAppStore(dir)).toThrow();
  });
});
