/** P8-B2: the mock bridge's learning review, used by the Learned cards until main is wired in E2E. */
import { describe, expect, it } from 'vitest';
import { createMockBridge } from '../src/mockBridge';
import type { LearnProposalView } from '../src/bridge';

const fact: LearnProposalView = {
  id: 'p1',
  kind: 'memory',
  scope: 'user',
  botName: null,
  text: 'Likes the numbers first.',
  skillName: null,
  skillSteps: null,
  updatesSkill: false,
  threadId: 't1',
  createdAt: '2026-12-12T12:00:00.000Z',
  action: 'add',
  before: null,
  outside: false,
};

describe('mock learn.* (P8-B2)', () => {
  it('lists, keeps once, discards and switches the review', async () => {
    const mock = createMockBridge({ learn: { proposals: [fact, { ...fact, id: 'p2' }] } });
    expect(await mock.invoke('learn.list', {})).toEqual({ ok: true, data: { review: true, proposals: [fact, { ...fact, id: 'p2' }] } });
    expect(await mock.invoke('learn.keep', { id: 'p1', text: 'Mine.' })).toEqual({ ok: true, data: { kept: true, problem: null } });
    expect(await mock.invoke('learn.keep', { id: 'p1' })).toEqual({ ok: true, data: { kept: false, problem: 'gone' } });
    expect(await mock.invoke('learn.discard', { id: 'p2' })).toEqual({ ok: true, data: { discarded: true } });
    expect(await mock.invoke('learn.setReview', { review: false })).toEqual({ ok: true, data: { review: false, proposals: [] } });
  });

  it('refuses extra keys and empty words', async () => {
    const mock = createMockBridge({ learn: { proposals: [fact] } });
    expect(await mock.invoke('learn.keep', { id: 'p1', text: ' ' })).toMatchObject({ ok: false });
    expect(await mock.invoke('learn.keep', { id: 'p1', scope: 'bot' } as never)).toMatchObject({ ok: false });
    expect(await mock.invoke('learn.setReview', { review: 'yes' } as never)).toMatchObject({ ok: false });
  });
});
