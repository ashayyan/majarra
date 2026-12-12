import { describe, expect, it } from 'vitest';
import { botCreateSchema, botSchema } from '../src/bot.js';
import { IPC_CHANNEL_NAMES } from '../src/channels.js';
import { FALLBACK_REASONS, runFallbackSchema } from '../src/engine.js';
import { parseIpcRequest } from '../src/ipc.js';
import { PLAN_ENGINES, USAGE_PLANS_MAX, usagePlanSchema, usageResponseSchemas } from '../src/usage.js';

/** P3-B12: spread work across the person's own plans. */
const BOT_ID = '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60';

const plan = {
  engine: 'codex',
  usedPercent: 62,
  windowMins: 300,
  resetsAt: 1_796_909_400_000,
  reportedAt: 1_796_900_000_000,
  limitedAt: null,
  limitedUntil: null,
  full: false,
};

describe('plan headroom over IPC (P3-B12)', () => {
  it('lists the subscription engines whose plans it reads', () => {
    expect([...PLAN_ENGINES]).toEqual(['claude', 'codex', 'copilot']);
  });

  it('usage.plans takes nothing and answers each plan strictly', () => {
    expect(IPC_CHANNEL_NAMES).toContain('usage.plans');
    expect(parseIpcRequest('usage.plans', {}).ok).toBe(true);
    expect(parseIpcRequest('usage.plans', { engine: 'codex' }).ok).toBe(false);
    const schema = usageResponseSchemas['usage.plans'];
    expect(schema.safeParse({ plans: [plan] }).success).toBe(true);
    expect(schema.safeParse({ plans: [{ ...plan, engine: 'openai' }] }).success).toBe(false);
    expect(schema.safeParse({ plans: [{ ...plan, usedPercent: -1 }] }).success).toBe(false);
    expect(schema.safeParse({ plans: [{ ...plan, account: 'me@example.com' }] }).success).toBe(false);
    expect(usagePlanSchema.safeParse({ ...plan, usedPercent: null, windowMins: null, resetsAt: null, reportedAt: null }).success).toBe(true);
    expect(schema.safeParse({ plans: Array.from({ length: USAGE_PLANS_MAX + 1 }, () => plan) }).success).toBe(false);
  });

  it('a bot may say to use a backup at once when its plan is out of room; off by default', () => {
    expect(botCreateSchema.safeParse({ name: 'A', avatar: 'sky', skipFullPlan: true }).success).toBe(true);
    expect(botCreateSchema.safeParse({ name: 'A', avatar: 'sky', skipFullPlan: 'yes' }).success).toBe(false);
    expect(parseIpcRequest('bot.update', { botId: BOT_ID, skipFullPlan: false }).ok).toBe(true);
    expect(botSchema.shape.skipFullPlan.safeParse(true).success).toBe(true);
  });

  it('a backup that answered because the plan was full names the plan and when it has room again', () => {
    expect(FALLBACK_REASONS).toContain('PLAN_FULL');
    expect(runFallbackSchema.safeParse({ engine: 'codex', reason: 'PLAN_FULL', from: 'claude', until: 1_796_909_400_000 }).success).toBe(true);
    expect(runFallbackSchema.safeParse({ engine: 'codex', reason: 'PLAN_FULL', from: 'claude' }).success).toBe(true);
    expect(runFallbackSchema.safeParse({ engine: 'codex', reason: 'RATE_LIMITED' }).success).toBe(true);
    expect(runFallbackSchema.safeParse({ engine: 'codex', reason: 'PLAN_FULL', until: -5 }).success).toBe(false);
  });
});
