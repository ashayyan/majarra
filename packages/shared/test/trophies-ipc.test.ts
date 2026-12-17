import { describe, expect, it } from 'vitest';
import { parseIpcRequest, rewardKind, SEASON_CHALLENGE_IDS, SEASON_REWARD_IDS, TROPHY_IDS, trophyResponseSchemas } from '../src/index.js';

const BOT = '00000000-0000-4000-8000-000000000001';

const state = {
  trophies: [{ id: 'caravan_first_job', set: 'caravan', tier: 'bronze', earnedAt: '2026-12-17T10:00:00.000Z', seen: false }],
  season: {
    number: 1,
    startsOn: '2026-12-14',
    endsOn: '2027-02-07',
    points: 30,
    challenges: [{ id: 'job_done', points: 10, doneAt: null, progress: { done: 0, goal: 1 } }],
    track: [{ points: 30, reward: 'badge_comet' }],
  },
  owned: ['badge_comet'],
  equipped: { theme: null, skins: {}, badges: { [BOT]: 'badge_comet' } },
  partnerRewards: [],
};

describe('trophies IPC (2026-12-17)', () => {
  it('has 20 to 30 season challenges, cosmetic rewards only, and a platinum per constellation', () => {
    expect(SEASON_CHALLENGE_IDS.length).toBeGreaterThanOrEqual(20);
    expect(SEASON_CHALLENGE_IDS.length).toBeLessThanOrEqual(30);
    for (const id of SEASON_REWARD_IDS) expect(['badge', 'skin', 'theme']).toContain(rewardKind(id));
    expect(TROPHY_IDS.filter((id) => id.endsWith('_platinum'))).toHaveLength(4);
  });

  it('takes only known trophies, owned-kind slots and bot ids', () => {
    expect(parseIpcRequest('trophies.get', {}).ok).toBe(true);
    expect(parseIpcRequest('trophies.seen', { ids: ['caravan_first_job'] }).ok).toBe(true);
    expect(parseIpcRequest('trophies.seen', { ids: ['made_up'] }).ok).toBe(false);
    expect(parseIpcRequest('trophies.equip', { kind: 'theme', item: 'theme_dawn' }).ok).toBe(true);
    expect(parseIpcRequest('trophies.equip', { kind: 'skin', botId: BOT, item: null }).ok).toBe(true);
    expect(parseIpcRequest('trophies.equip', { kind: 'badge', item: 'badge_comet' }).ok).toBe(false);
  });

  it('answers carry no partner offer and nothing else', () => {
    expect(trophyResponseSchemas['trophies.get'].safeParse(state).success).toBe(true);
    const partner = { id: BOT, partner: 'Someone', title: 'Credit', optedIn: false };
    expect(trophyResponseSchemas['trophies.get'].safeParse({ ...state, partnerRewards: [partner] }).success).toBe(false);
    expect(trophyResponseSchemas['trophies.get'].safeParse({ ...state, leaderboard: [] }).success).toBe(false);
  });
});
