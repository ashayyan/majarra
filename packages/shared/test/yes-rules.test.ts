import { describe, expect, it } from 'vitest';
import { DEFAULT_AUTO_REVIEW, DEFAULT_YES_RULES, LOCKED_ACTION_CLASSES, autoReviewSettingSchema, readYesRules, yesRulesSchema } from '../src/yes-rules.js';
import { IPC_CHANNEL_NAMES } from '../src/channels.js';
import { parseIpcRequest } from '../src/ipc.js';

describe('which actions need a yes (P12-L1)', () => {
  it('defaults to each bot’s level, with spend and passwords always asking', () => {
    expect(DEFAULT_YES_RULES).toEqual({ send: 'bot_level', publish: 'bot_level', delete: 'bot_level', write: 'bot_level', spend: 'ask', password: 'ask' });
    expect([...LOCKED_ACTION_CLASSES]).toEqual(['spend', 'password']);
  });

  it('never lets spend or passwords be set to anything but ask', () => {
    expect(yesRulesSchema.safeParse({ ...DEFAULT_YES_RULES, send: 'no_ask' }).success).toBe(true);
    expect(yesRulesSchema.safeParse({ ...DEFAULT_YES_RULES, spend: 'no_ask' }).success).toBe(false);
    expect(yesRulesSchema.safeParse({ ...DEFAULT_YES_RULES, password: 'bot_level' }).success).toBe(false);
    expect(yesRulesSchema.safeParse({ ...DEFAULT_YES_RULES, extra: 'ask' }).success).toBe(false);
    expect(readYesRules({ spend: 'no_ask', password: 'no_ask', send: 'ask' })).toEqual({ ...DEFAULT_YES_RULES, send: 'ask' });
    expect(readYesRules('nonsense')).toEqual(DEFAULT_YES_RULES);
  });

  it('the review lets a low-risk step run only when the person says so', () => {
    expect(DEFAULT_AUTO_REVIEW).toEqual({ enabled: false, allowLow: false });
    expect(autoReviewSettingSchema.parse({ enabled: true })).toEqual({ enabled: true, allowLow: false });
    expect(parseIpcRequest('settings.setAutoReview', { enabled: true, allowLow: true }).ok).toBe(true);
    expect(parseIpcRequest('settings.setAutoReview', { enabled: true, allowLow: 'yes' }).ok).toBe(false);
  });

  it('has a get and a set channel', () => {
    expect(IPC_CHANNEL_NAMES).toContain('settings.getYesRules');
    expect(IPC_CHANNEL_NAMES).toContain('settings.setYesRules');
    expect(parseIpcRequest('settings.setYesRules', { ...DEFAULT_YES_RULES, delete: 'ask' }).ok).toBe(true);
    expect(parseIpcRequest('settings.setYesRules', { ...DEFAULT_YES_RULES, spend: 'no_ask' }).ok).toBe(false);
  });
});
