import { describe, expect, it } from 'vitest';
import { STARTUP_STRINGS } from '../src/startup-strings.js';

describe('STARTUP_STRINGS (P1.5-F3 follow-up)', () => {
  it('names the app and says what happened and what to do', () => {
    expect(STARTUP_STRINGS.title).toBe('Majarra');
    expect(STARTUP_STRINGS.databaseFailed).toMatch(/database/i);
    expect(STARTUP_STRINGS.uiFailed).toMatch(/reinstall/i);
  });

  it('offers the copy with its date, and says what happens to newer chats', () => {
    expect(STARTUP_STRINGS.tooNewCopy).toContain('{date}');
    expect(STARTUP_STRINGS.tooNewCopy).toMatch(/newer chats stay/i);
    expect(STARTUP_STRINGS.tooNewNoCopy).toMatch(/install the newer majarra/i);
    expect(STARTUP_STRINGS.paused).toMatch(/messages.*until you send/i);
    expect(STARTUP_STRINGS.databaseWhere).toContain('{folder}');
  });

  it('never ends a message with an exclamation mark (Suhail voice)', () => {
    for (const value of Object.values(STARTUP_STRINGS)) expect(value).not.toMatch(/!$/);
  });
});
