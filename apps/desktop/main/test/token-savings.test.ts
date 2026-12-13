import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDefaultHandlers, NotImplementedError } from '../src/handlers.js';
import { SETTINGS_FILE_NAME } from '../src/locale.js';
import { openTokenSavings } from '../src/token-savings.js';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'majarra-token-savings-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const saved = (dir: string): unknown => JSON.parse(readFileSync(join(dir, SETTINGS_FILE_NAME), 'utf8'));

describe('openTokenSavings (P9-F1)', () => {
  it('is off in a fresh profile', () => {
    const savings = openTokenSavings(tempDir());
    expect(savings.get()).toEqual({ toolOutputStore: false });
    expect(savings.toolOutputStore()).toBe(false);
  });

  it('keeps the switch in settings.json under the key a hand edit used, next to the language', () => {
    const dir = tempDir();
    writeFileSync(join(dir, SETTINGS_FILE_NAME), JSON.stringify({ locale: 'ar' }));
    const savings = openTokenSavings(dir);
    expect(savings.set({ toolOutputStore: true })).toEqual({ toolOutputStore: true });
    // Read live, so the next tool call follows the switch without a restart.
    expect(savings.toolOutputStore()).toBe(true);
    expect(saved(dir)).toEqual({ locale: 'ar', toolOutputStore: true });
    expect(openTokenSavings(dir).get()).toEqual({ toolOutputStore: true });
    savings.set({ toolOutputStore: false });
    expect(saved(dir)).toEqual({ locale: 'ar', toolOutputStore: false });
  });

  it('honours a hand edit made before the switch existed, and reads anything else as off', () => {
    const on = tempDir();
    writeFileSync(join(on, SETTINGS_FILE_NAME), JSON.stringify({ toolOutputStore: true }));
    expect(openTokenSavings(on).toolOutputStore()).toBe(true);
    const odd = tempDir();
    writeFileSync(join(odd, SETTINGS_FILE_NAME), JSON.stringify({ toolOutputStore: 'yes' }));
    expect(openTokenSavings(odd).toolOutputStore()).toBe(false);
    const broken = tempDir();
    writeFileSync(join(broken, SETTINGS_FILE_NAME), '{not json');
    expect(openTokenSavings(broken).toolOutputStore()).toBe(false);
  });
});

describe('settings.*TokenSavings handlers (P9-F1)', () => {
  it('are not implemented without the settings', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['settings.getTokenSavings']({})).rejects.toBeInstanceOf(NotImplementedError);
    await expect(handlers['settings.setTokenSavings']({ toolOutputStore: true })).rejects.toBeInstanceOf(NotImplementedError);
  });

  it('read and save the switch', async () => {
    const dir = tempDir();
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', tokenSavings: openTokenSavings(dir) });
    await expect(handlers['settings.getTokenSavings']({})).resolves.toEqual({ toolOutputStore: false });
    await expect(handlers['settings.setTokenSavings']({ toolOutputStore: true })).resolves.toEqual({ toolOutputStore: true });
    expect(saved(dir)).toEqual({ toolOutputStore: true });
  });
});
