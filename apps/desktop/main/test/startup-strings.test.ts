import { describe, expect, it } from 'vitest';
import { startupStrings } from '../src/startup-strings.js';

describe('startupStrings (P1.5-F3 follow-up)', () => {
  it('has every native startup message in Arabic and English', () => {
    const ar = startupStrings('ar');
    const en = startupStrings('en');
    expect(Object.keys(ar).sort()).toEqual(Object.keys(en).sort());
    for (const value of Object.values(ar)) expect(value).toMatch(/[؀-ۿ]/);
    for (const value of Object.values(en)) expect(value).not.toMatch(/[؀-ۿ]/);
    expect(ar.title).toBe('مجرة');
    expect(en.title).toBe('Majarra');
    expect(en.databaseFailed).toMatch(/database/i);
    expect(en.uiFailed).toMatch(/reinstall/i);
    expect(ar.databaseFailed).toBe('تعذّر فتح قاعدة البيانات المحلية، لذا لن يعمل التطبيق الآن.');
  });

  it('never ends a message with an exclamation mark (Suhail voice)', () => {
    for (const locale of ['ar', 'en'] as const) {
      for (const value of Object.values(startupStrings(locale))) expect(value).not.toMatch(/!$/);
    }
  });
});
