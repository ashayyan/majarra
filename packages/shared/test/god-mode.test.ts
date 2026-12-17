/** God mode (2026-12-17): the phrase and the request the window sends to turn it on. */
import { describe, expect, it } from 'vitest';
import { GOD_MODE_PHRASES, godModeRequestSchemas, godPhraseMatches } from '../src/god-mode.js';

const T = '11111111-1111-4111-8111-111111111111';
const ok = { scope: { kind: 'chat', threadId: T }, minutes: 60, untilJobEnd: true, cap: 100, currency: 'SAR', phrase: GOD_MODE_PHRASES.en };

describe('God mode request', () => {
  it('takes the phrase in English or Arabic, spacing, case and end marks aside', () => {
    expect(godPhraseMatches('I take the risk')).toBe(true);
    expect(godPhraseMatches(' i take  the RISK! ')).toBe(true);
    expect(godPhraseMatches('أتحمل المخاطرة')).toBe(true);
    expect(godPhraseMatches('أتحمّل المخاطرة.')).toBe(true);
    for (const bad of ['', 'yes', 'I take the', 'I take the risk and more', 42, null]) expect(godPhraseMatches(bad)).toBe(false);
  });

  it('refuses a request without the phrase, an unknown window, a cap over the limit or another currency', () => {
    const enable = godModeRequestSchemas['godMode.enable'];
    expect(enable.safeParse(ok).success).toBe(true);
    expect(enable.safeParse({ ...ok, phrase: 'ok' }).success).toBe(false);
    expect(enable.safeParse({ ...ok, minutes: 30 }).success).toBe(false);
    expect(enable.safeParse({ ...ok, cap: 10_001 }).success).toBe(false);
    expect(enable.safeParse({ ...ok, cap: -1 }).success).toBe(false);
    expect(enable.safeParse({ ...ok, currency: 'BTC' }).success).toBe(false);
    expect(enable.safeParse({ ...ok, scope: { kind: 'bot', botId: 'x' } }).success).toBe(false);
  });
});
