import { describe, expect, it } from 'vitest';
import { allowRuleSchema, allowScopeSchema, ALLOW_RULES_MAX } from '../src/always-allow.js';
import { IPC_CHANNEL_NAMES } from '../src/channels.js';
import { parseIpcRequest } from '../src/ipc.js';

describe('Always allow schemas (P12-L2)', () => {
  it('a scope fits its kind', () => {
    expect(allowScopeSchema.safeParse({ kind: 'tool', tool: 'Write', value: '' }).success).toBe(true);
    expect(allowScopeSchema.safeParse({ kind: 'tool', tool: 'Write', value: 'x' }).success).toBe(false);
    expect(allowScopeSchema.safeParse({ kind: 'command', tool: 'Bash', value: ' ' }).success).toBe(false);
    expect(allowScopeSchema.safeParse({ kind: 'host', tool: 'Fetch', value: 'example.com', extra: 1 }).success).toBe(false);
    expect(allowScopeSchema.safeParse({ kind: 'anything', tool: 'Bash', value: 'x' }).success).toBe(false);
  });

  it('a rule is strict', () => {
    const rule = { id: '00000000-0000-4000-8000-000000000001', botId: null, scope: { kind: 'tool', tool: 'Write', value: '' }, effect: 'allow', createdAt: '2026-12-12T00:00:00.000Z' };
    expect(allowRuleSchema.safeParse(rule).success).toBe(true);
    expect(allowRuleSchema.safeParse({ ...rule, id: 'x' }).success).toBe(false);
    expect(allowRuleSchema.safeParse({ ...rule, budget: 5 }).success).toBe(false);
    expect(allowRuleSchema.safeParse({ ...rule, effect: 'deny' }).success).toBe(false);
    expect(ALLOW_RULES_MAX).toBe(20);
  });

  it('any tool or any bot is for Ask first rules only (P12-L4)', () => {
    const rule = { id: '00000000-0000-4000-8000-000000000001', botId: '*', scope: { kind: 'host', tool: '*', value: 'shop.example' }, effect: 'ask', createdAt: '2026-12-12T00:00:00.000Z' };
    expect(allowRuleSchema.safeParse(rule).success).toBe(true);
    expect(allowRuleSchema.safeParse({ ...rule, effect: 'allow' }).success).toBe(false);
    expect(allowRuleSchema.safeParse({ ...rule, effect: 'allow', botId: 'bot-a' }).success).toBe(false);
    expect(parseIpcRequest('settings.addAskRule', { botId: '*', scope: rule.scope }).ok).toBe(true);
    expect(parseIpcRequest('settings.addAskRule', { botId: '*', scope: rule.scope, effect: 'allow' }).ok).toBe(false);
  });

  it('a Never rule may name any tool and any bot', () => {
    const scope = { kind: 'command', tool: '*', value: 'git push' };
    expect(allowRuleSchema.safeParse({ id: '00000000-0000-4000-8000-000000000001', botId: '*', scope, effect: 'never', createdAt: '2026-12-24T00:00:00.000Z' }).success).toBe(true);
    expect(parseIpcRequest('settings.addNeverRule', { botId: null, scope }).ok).toBe(true);
    expect(parseIpcRequest('settings.addNeverRule', { botId: null, scope, effect: 'never' }).ok).toBe(false);
  });

  it('the channels exist and take only their fields; approval.decide takes always only as true', () => {
    for (const c of ['approval.alwaysOffer', 'settings.listAllowRules', 'settings.removeAllowRule']) expect(IPC_CHANNEL_NAMES).toContain(c);
    expect(parseIpcRequest('approval.alwaysOffer', { approvalId: 'ap-1' }).ok).toBe(true);
    expect(parseIpcRequest('approval.alwaysOffer', { approvalId: 'ap-1', scope: {} }).ok).toBe(false);
    expect(parseIpcRequest('settings.removeAllowRule', { id: 'not-a-uuid' }).ok).toBe(false);
    expect(parseIpcRequest('approval.decide', { approvalId: 'ap-1', decision: 'approve', always: true }).ok).toBe(true);
    expect(parseIpcRequest('approval.decide', { approvalId: 'ap-1', decision: 'approve', always: false }).ok).toBe(false);
    expect(parseIpcRequest('approval.decide', { approvalId: 'ap-1', decision: 'approve' }).ok).toBe(true);
  });
});
