/** P12-L1: which actions need a yes. Spend and passwords always ask; no_ask never beats a floor or taint. */
import { describe, expect, it } from 'vitest';
import { DEFAULT_YES_RULES, type ApprovalLevel, type PolicyLevel, type YesRules } from '@majarra/shared';
import { actionClassFor, decideApproval, type ApprovalCall } from '../../src/policy/approval-policy.js';

const WS = '/home/u/majarra/workspace';
const ctx = (level: PolicyLevel | ApprovalLevel, rules: Partial<YesRules> = {}, tainted = false) => ({
  level,
  tainted,
  workspaceDirs: [WS],
  yesRules: { ...DEFAULT_YES_RULES, ...rules } as YesRules,
});
const call = (tool: string, input: unknown = { id: 'x' }): ApprovalCall => ({ tool, engineRisk: 'medium', input });

const SEND = call('mcp__majarra__gmail__send_email', { to: 'a@b.c' });
const PUBLISH = call('mcp__majarra__x__publish_tweet', { text: 'hi' });
const DELETE = call('mcp__majarra__notion__delete_page');
const WRITE = call('mcp__majarra__notion__update_page');
const PAY = call('mcp__majarra__stripe__create_payment', { amount: 5 });
const PASSWORD = call('mcp__majarra__vault__update_password');

describe('actionClassFor (P12-L1)', () => {
  it('names the kind of action', () => {
    expect(actionClassFor(SEND, null)?.cls).toBe('send');
    expect(actionClassFor(PUBLISH, null)?.cls).toBe('publish');
    expect(actionClassFor(call('mcp__majarra__blog__publish_article'), null)?.cls).toBe('publish');
    expect(actionClassFor(DELETE, null)?.cls).toBe('delete');
    expect(actionClassFor(WRITE, null)?.cls).toBe('write');
    expect(actionClassFor(PAY, null)?.cls).toBe('spend');
    expect(actionClassFor(call('mcp__majarra__shop__checkout_cart'), null)?.cls).toBe('spend');
    expect(actionClassFor(call('mcp__majarra__stripe__refund_charge'), null)?.cls).toBe('spend');
    expect(actionClassFor(PASSWORD, null)?.cls).toBe('password');
    expect(actionClassFor(call('mcp__majarra__vault__get_secret'), null)?.cls).toBe('password');
  });

  it('leaves reads and the agent’s own tools to the level', () => {
    expect(actionClassFor(call('mcp__majarra__gmail__list_messages'), null)).toBeNull();
    expect(actionClassFor(call('Bash', { command: 'npm test' }), null)).toBeNull();
    expect(actionClassFor(call('Write', { file_path: `${WS}/a`, content: 'x' }), null)).toBeNull();
  });

  it('counts a key or password path as a password action', () => {
    expect(actionClassFor(call('Read', { file_path: '/home/u/.ssh/id_rsa' }), 'credential')?.cls).toBe('password');
  });
});

describe('decideApproval with yes rules (P12-L1)', () => {
  it('keeps today’s behaviour with the default rules', () => {
    expect(decideApproval(ctx('full_access'), WRITE).action).toBe('allow');
    expect(decideApproval(ctx('full_access'), SEND).action).toBe('ask');
    expect(decideApproval(ctx('just_do_it'), WRITE).action).toBe('ask');
    expect(decideApproval(ctx('full_access'), call('mcp__majarra__gmail__list_messages')).action).toBe('allow');
  });

  it('ask makes that kind ask at every level, Full access included', () => {
    expect(decideApproval(ctx('full_access', { write: 'ask' }), WRITE).action).toBe('ask');
    expect(decideApproval(ctx('just_do_it', { write: 'ask' }), call('mcp__majarra__gmail__list_messages')).action).toBe('allow');
  });

  it('no_ask lets a send, post, delete or write go ahead on Just do it and Full access', () => {
    const open = { send: 'no_ask', publish: 'no_ask', delete: 'no_ask', write: 'no_ask' } as const;
    for (const level of ['just_do_it', 'full_access'] as const) {
      for (const c of [SEND, PUBLISH, DELETE, WRITE]) expect(decideApproval(ctx(level, open), c).action, `${level} ${c.tool}`).toBe('allow');
    }
  });

  it('no_ask still asks on bots that ask, after untrusted content, past a floor and for unknown tools', () => {
    const open = { send: 'no_ask', write: 'no_ask' } as const;
    expect(decideApproval(ctx('ask_risky', open), SEND).action).toBe('ask');
    expect(decideApproval(ctx('ask_always', open), SEND).action).toBe('ask');
    expect(decideApproval(ctx('just_do_it', open, true), SEND).action).toBe('ask');
    expect(decideApproval(ctx('full_access', open, true), SEND).action).toBe('ask');
    expect(decideApproval(ctx('just_do_it', open), { tool: 'mcp__majarra__gmail__send_email', engineRisk: 'medium', input: undefined }).action).toBe('ask');
    expect(decideApproval(ctx('just_do_it', open), call('mcp__majarra__drive__upload_file', { path: '/home/u/Documents/tax.pdf' })).action).toBe('ask');
    expect(decideApproval(ctx('just_do_it', open), call('mcp__majarra__crm__frobnicate')).action).toBe('ask');
  });

  it('spending money and passwords always ask, whatever is stored', () => {
    const forced = { spend: 'no_ask', password: 'no_ask' } as unknown as Partial<YesRules>;
    for (const level of ['just_do_it', 'full_access'] as const) {
      expect(decideApproval(ctx(level, forced), PAY).action).toBe('ask');
      expect(decideApproval(ctx(level, forced), PASSWORD).action).toBe('ask');
      expect(decideApproval(ctx(level, { write: 'no_ask' }), PAY).action).toBe('ask');
    }
    // Full access used to run a connector write that pays; it now asks.
    expect(decideApproval({ level: 'full_access', tainted: false, workspaceDirs: [WS] }, PAY).action).toBe('ask');
  });
});

describe('a calendar event with guests reaches other people (P6-B3)', () => {
  const EVENT = call('mcp__majarra__googlecalendar__create_event', { summary: 'Plan', start: '2026-12-14T10:00:00Z' });
  const WITH_GUESTS = call('mcp__majarra__googlecalendar__create_event', { summary: 'Plan', attendees: [{ email: 'sam@example.com' }] });
  const MOVED_WITH_GUESTS = call('mcp__majarra__googlecalendar__update_event', { eventId: 'e1', event: { guests: ['sam@example.com'] } });

  it('counts as a send, so it asks even on Full access', () => {
    expect(actionClassFor(EVENT, null)?.cls).toBe('write');
    expect(actionClassFor(WITH_GUESTS, null)?.cls).toBe('send');
    expect(actionClassFor(MOVED_WITH_GUESTS, null)?.cls).toBe('send');
    expect(decideApproval(ctx('full_access'), WITH_GUESTS).action).toBe('ask');
    expect(decideApproval(ctx('full_access'), MOVED_WITH_GUESTS).action).toBe('ask');
    expect(decideApproval(ctx('just_do_it', { write: 'no_ask' }), WITH_GUESTS).action).toBe('ask');
    expect(decideApproval(ctx('just_do_it'), EVENT).action).toBe('ask');
  });

  it('an empty guest list is no guest', () => {
    expect(actionClassFor(call('mcp__majarra__googlecalendar__create_event', { attendees: [] }), null)?.cls).toBe('write');
    expect(actionClassFor(call('mcp__majarra__googlecalendar__create_event', { attendees: '' }), null)?.cls).toBe('write');
  });

  it('a read with a guest field is still a read', () => {
    expect(actionClassFor(call('mcp__majarra__googlecalendar__list_events', { attendees: ['sam@example.com'] }), null)).toBeNull();
  });
});
