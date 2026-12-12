import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LEARN_SETTINGS,
  LEARN_CHANNELS,
  LEARN_TEXT_MAX,
  learnRequestSchemas,
  learnResponseSchemas,
  type LearnProposalView,
} from '../src/index.js';

const proposal: LearnProposalView = {
  id: 'p1',
  kind: 'memory',
  scope: 'user',
  botName: null,
  text: 'Prefers numbers first.',
  skillName: null,
  skillSteps: null,
  updatesSkill: false,
  threadId: 't1',
  createdAt: '2026-12-12T12:00:00.000Z',
};

describe('learn IPC (P8-B2)', () => {
  it('lists its channels and reviews by default', () => {
    expect(LEARN_CHANNELS).toEqual(['learn.list', 'learn.keep', 'learn.discard', 'learn.setReview']);
    expect(DEFAULT_LEARN_SETTINGS).toEqual({ review: true });
  });

  it('keep takes the person’s own words within the fact limit, and nothing else', () => {
    const keep = learnRequestSchemas['learn.keep'];
    expect(keep.safeParse({ id: 'p1' }).success).toBe(true);
    expect(keep.safeParse({ id: 'p1', text: 'Mine.' }).success).toBe(true);
    expect(keep.safeParse({ id: 'p1', text: '' }).success).toBe(false);
    expect(keep.safeParse({ id: 'p1', text: 'x'.repeat(LEARN_TEXT_MAX + 1) }).success).toBe(false);
    expect(keep.safeParse({ id: 'p1', scope: 'bot' }).success).toBe(false);
  });

  it('state carries proposals; keep answers a known problem or none', () => {
    expect(learnResponseSchemas['learn.list'].safeParse({ review: true, proposals: [proposal] }).success).toBe(true);
    expect(learnResponseSchemas['learn.list'].safeParse({ review: true, proposals: [{ ...proposal, kind: 'rule' }] }).success).toBe(false);
    expect(learnResponseSchemas['learn.keep'].safeParse({ kept: false, problem: 'secret' }).success).toBe(true);
    expect(learnResponseSchemas['learn.keep'].safeParse({ kept: false, problem: 'other' }).success).toBe(false);
  });
});
