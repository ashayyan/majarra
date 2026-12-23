import { describe, expect, it } from 'vitest';
import { STARTUP_STRINGS } from '../src/startup-strings.js';

describe('STARTUP_STRINGS (P1.5-F3 follow-up)', () => {
  it('names the app and says what happened and what to do', () => {
    expect(STARTUP_STRINGS.title).toBe('Majarra');
    expect(STARTUP_STRINGS.databaseFailed).toMatch(/database/i);
    expect(STARTUP_STRINGS.uiFailed).toMatch(/reinstall/i);
  });

  it('never ends a message with an exclamation mark (Suhail voice)', () => {
    for (const value of Object.values(STARTUP_STRINGS)) expect(value).not.toMatch(/!$/);
  });
});
