import { describe, expect, it } from 'vitest';
import { orchestraRequestSchemas, parseTeamUpdatedPayload, replyWhySchema, teamLiveSchema, TEAM_WORDS_MAX, type TeamLive } from '../src/team-live.js';
import { TEAM_NAME_MAX, TEAM_PART_MAX, TEAM_ROLE_LABEL_MAX, TEAM_ROLES_MAX } from '../src/model-team.js';
import { ID, checkChannels, checkPush } from './channel-table.js';

const role = { id: 'a1', kind: 'builder', label: 'Builder', part: null, botId: null, engine: 'claude', model: null, effort: null, stage: 0, reviews: null, backups: [], capUsd: null, minutes: null };
const draft = { name: 'Pair', botId: ID, style: 'work', quick: false, asks: 10, roles: [role] };
const used = { engine: 'claude', model: null };
const live: TeamLive = {
  teamRunId: ID,
  threadId: ID,
  teamId: null,
  teamName: 'Pair',
  style: 'work',
  status: 'running',
  roles: [{ roleId: 'a1', label: 'Builder', kind: 'builder', stage: 0, threadId: ID, used, planned: used, state: 'working', startedAt: null, seconds: 3 }],
  helpers: [{ threadId: ID, roleId: null, title: 'Look it up', state: 'done', used }],
  sentBack: 0,
  asks: { used: 1, max: 10 },
};

describe('orchestra requests', () => {
  checkChannels(orchestraRequestSchemas, {
    'thread.setTeam': { good: { threadId: ID, teamId: null }, bad: { threadId: ID } },
    'team.check': { good: { draft, unattended: true }, bad: { teamId: ID, draft, unattended: true } },
    'team.live': { good: { threadId: ID }, bad: { threadId: 'x' } },
    'team.continue': { good: { teamRunId: ID }, bad: { runId: ID } },
    'team.keep': { good: { teamRunId: ID, roleId: 'a1' }, bad: { teamRunId: ID, roleId: 'Not an id' } },
  });
});

describe('team.updated', () => {
  it('carries how a team stands, or a chat with helpers and no team', () => {
    checkPush(parseTeamUpdatedPayload, live);
    checkPush(parseTeamUpdatedPayload, { ...live, teamRunId: null, roles: [] });
    expect(teamLiveSchema.safeParse({ ...live, status: 'lost' }).success).toBe(false);
  });
});

describe('why a reply came from another model', () => {
  it('is a code from a closed list and one short line', () => {
    expect(replyWhySchema.safeParse({ code: 'backup', detail: 'Claude Code was at its limit' }).success).toBe(true);
    expect(replyWhySchema.safeParse({ code: 'mood', detail: '' }).success).toBe(false);
  });
});

it('the words of a draft go to the check alone, and no more than a whole team holds', () => {
  const check = orchestraRequestSchemas['team.check'];
  expect(check.safeParse({ words: 'Deploy' }).success).toBe(true);
  expect(check.safeParse({ words: 'Deploy', teamId: ID }).success).toBe(false);
  expect(check.safeParse({ words: 'x'.repeat(TEAM_WORDS_MAX + 1) }).success).toBe(false);
  // Twelve roles with everything filled in, as they began and as they are.
  const role = TEAM_ROLE_LABEL_MAX + TEAM_PART_MAX + 5 * 100 + 200;
  expect(2 * (TEAM_NAME_MAX + 100 + TEAM_ROLES_MAX * role)).toBeLessThan(TEAM_WORDS_MAX);
});
