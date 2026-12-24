/** God mode (2026-12-17): the phrase and the request the window sends to turn it on. */
import { describe, expect, it } from 'vitest';
import { GOD_MODE_PHRASE, godModeRequestSchemas, godModeResponseSchemas, godPhraseMatches } from '../src/god-mode.js';
import { checkChannels } from './channel-table.js';

const T = '11111111-1111-4111-8111-111111111111';
const ok = { scope: { kind: 'chat', threadId: T }, minutes: 60, untilJobEnd: true, cap: 100, currency: 'SAR', phrase: GOD_MODE_PHRASE };

describe('God mode request', () => {
  it('takes the phrase with spacing, case and end marks aside', () => {
    expect(godPhraseMatches('I take the risk')).toBe(true);
    expect(godPhraseMatches(' i take  the RISK! ')).toBe(true);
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

  it('is for this PC unless a computer is named, and may stay on for 12 hours or 3 days', () => {
    const enable = godModeRequestSchemas['godMode.enable'];
    expect(enable.parse(ok).target).toEqual({ kind: 'pc' });
    expect(enable.safeParse({ ...ok, target: { kind: 'machine', machineId: T }, minutes: 4320 }).success).toBe(true);
    expect(enable.safeParse({ ...ok, minutes: 720 }).success).toBe(true);
    expect(enable.safeParse({ ...ok, target: { kind: 'machine' } }).success).toBe(false);
    expect(enable.safeParse({ ...ok, target: { kind: 'pc', machineId: T } }).success).toBe(false);
  });
});

describe('God mode channels', () => {
  checkChannels(godModeRequestSchemas, {
    'godMode.get': { good: {}, bad: null },
    'godMode.enable': { good: ok, bad: { ...ok, minutes: 30 } },
    'godMode.stop': { good: { id: 's1' }, bad: { id: '' } },
    'godMode.confirm': { good: { id: T }, bad: {} },
    'godMode.report': { good: { id: T }, bad: { id: 's1' } },
    'godMode.history': { good: { limit: 50 }, bad: { limit: 51 } },
    'godMode.answer': { good: { entryId: T, answer: 'text', text: 'Use the blue one' }, bad: { entryId: T, answer: 'text' } },
    'godMode.openPage': { good: { entryId: T }, bad: { url: 'https://example.com' } },
    'godMode.restore': { good: { sessionId: T, snapshotId: T }, bad: { sessionId: T } },
  });

  it('answer with a session that says where it works and whether it is paused', () => {
    const at = '2026-12-24T10:00:00.000Z';
    const session = { target: { kind: 'pc' }, status: 'paused', waiting: 1, id: 's1', scope: ok.scope, startedAt: at, endsAt: at, untilJobEnd: true, cap: 100, currency: 'SAR', spent: 0 };
    expect(godModeResponseSchemas['godMode.get'].safeParse({ sessions: [session], paymentReady: false }).success).toBe(true);
    const entry = { id: T, at, kind: 'parked', threadId: null, itemPosition: null, text: 'Sign in', why: null, parked: 'login', about: 'example.com', hasPage: true, answer: null, snapshotId: null };
    const report = { session, goal: null, ended: null, items: [], entries: [entry], more: false };
    expect(godModeResponseSchemas['godMode.report'].safeParse(report).success).toBe(true);
    // The address of the page never crosses.
    expect(godModeResponseSchemas['godMode.report'].safeParse({ ...report, entries: [{ ...entry, pageUrl: 'https://example.com' }] }).success).toBe(false);
    expect(Object.keys(godModeResponseSchemas).sort()).toEqual(Object.keys(godModeRequestSchemas).sort());
  });
});
