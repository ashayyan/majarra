import { describe, expect, it } from 'vitest';
import { IPC_CHANNEL_NAMES } from '../src/channels.js';
import { ipcRequestSchemas } from '../src/ipc.js';
import {
  OLD_TEAM_ROLES_MAX,
  effortLevels,
  engineEffort,
  modelTeamRequestSchemas,
  modelTeamResponseSchemas,
  oldTeamRoleSchema,
  teamDraftSchema,
  teamPackSchema,
} from '../src/model-team.js';

const bot = '00000000-0000-4000-8000-000000000001';
const role = (over: Record<string, unknown> = {}) => ({ kind: 'planner', label: '', engine: 'claude', model: 'opus', effort: 'high', capUsd: 1, ...over });

describe('model team schemas', () => {
  it('maps effort to each engine real setting and hides it where there is none', () => {
    expect(effortLevels('claude')).toEqual(['low', 'medium', 'high', 'max']);
    expect(engineEffort('codex', 'max')).toBe('xhigh');
    expect(effortLevels('openai')).toEqual(['low', 'medium', 'high']);
    expect(engineEffort('openai', 'max')).toBeNull();
    expect(effortLevels('copilot')).toEqual([]);
    expect(effortLevels('ollama')).toEqual([]);
    expect(engineEffort('claude', null)).toBeNull();
  });

  it('checks a role: custom needs a name, effort must exist on the engine, caps are positive', () => {
    expect(oldTeamRoleSchema.safeParse(role()).success).toBe(true);
    expect(oldTeamRoleSchema.safeParse(role({ kind: 'custom', label: '' })).success).toBe(false);
    expect(oldTeamRoleSchema.parse(role({ kind: 'custom', label: ' Translator ' })).label).toBe('Translator');
    expect(oldTeamRoleSchema.safeParse(role({ engine: 'copilot', effort: 'low' })).success).toBe(false);
    expect(oldTeamRoleSchema.safeParse(role({ engine: 'openai', effort: 'max' })).success).toBe(false);
    expect(oldTeamRoleSchema.safeParse(role({ engine: 'copilot', effort: null })).success).toBe(true);
    expect(oldTeamRoleSchema.safeParse(role({ capUsd: 0 })).success).toBe(false);
    expect(oldTeamRoleSchema.safeParse(role({ capUsd: 101 })).success).toBe(false);
    expect(oldTeamRoleSchema.safeParse(role({ model: '--danger' })).success).toBe(false);
    expect(oldTeamRoleSchema.safeParse(role({ label: 'a\nb' })).success).toBe(false);
  });

  it('takes 2 to 5 roles on save and estimate', () => {
    const save = modelTeamRequestSchemas['team.save'];
    expect(save.safeParse({ name: 'Ship it', botId: bot, roles: [role(), role({ kind: 'reviewer' })] }).success).toBe(true);
    expect(save.safeParse({ name: 'Ship it', botId: bot, roles: [role()] }).success).toBe(false);
    expect(save.safeParse({ name: 'x', botId: bot, roles: Array.from({ length: OLD_TEAM_ROLES_MAX + 1 }, () => role()) }).success).toBe(false);
    expect(save.safeParse({ name: ' ', botId: bot, roles: [role(), role()] }).success).toBe(false);
    expect(modelTeamRequestSchemas['team.estimate'].safeParse({ roles: [role(), role()] }).success).toBe(true);
  });

  it('a pack carries no bot and no unknown field', () => {
    const pack = { format: 'majarra.team-pack', version: 1, name: 'T', roles: [role(), role()] };
    expect(teamPackSchema.safeParse(pack).success).toBe(true);
    expect(teamPackSchema.safeParse({ ...pack, botId: bot }).success).toBe(false);
    expect(teamPackSchema.safeParse({ ...pack, roles: [{ ...role(), apiKey: 'x' }, role()] }).success).toBe(false);
  });

  it('every team channel is listed with a request and a response schema', () => {
    for (const name of Object.keys(modelTeamRequestSchemas)) {
      expect(IPC_CHANNEL_NAMES).toContain(name);
      expect(ipcRequestSchemas).toHaveProperty(name);
      expect(modelTeamResponseSchemas).toHaveProperty(name);
    }
  });
});

describe('a team as the person designs it', () => {
  const part = (over: Record<string, unknown> = {}) => ({
    id: 'a', kind: 'builder', label: 'Builder', part: null, botId: null, engine: 'claude', model: null, effort: null, stage: 0, reviews: null, backups: [], capUsd: null, minutes: null, ...over,
  });
  const sidekick = part({ id: 's', kind: 'sidekick', label: 'Quick one', stage: null });
  const team = (roles: unknown[], over: Record<string, unknown> = {}) => teamDraftSchema.safeParse({ name: 'Ship it', botId: bot, style: 'work', quick: false, asks: 10, roles, ...over }).success;

  it('takes 1 to 12 roles in steps with no gap', () => {
    expect(team([part()])).toBe(true);
    expect(team([part(), part({ id: 'b', label: 'Second' }), part({ id: 'c', label: 'Third', stage: 1 })])).toBe(true);
    expect(team([part(), part({ id: 'b', label: 'Second', stage: 2 })])).toBe(false);
    expect(team([part({ stage: 1 })])).toBe(false);
    expect(team([])).toBe(false);
    expect(team(Array.from({ length: 13 }, (_, i) => part({ id: `r${String(i)}`, label: `Role ${String(i)}` })))).toBe(false);
  });

  it('has one sidekick at most, outside the steps, and quick answers need it', () => {
    expect(team([part(), sidekick], { quick: true })).toBe(true);
    expect(team([part()], { quick: true })).toBe(false);
    expect(team([sidekick])).toBe(false);
    expect(team([part(), { ...sidekick, stage: 0 }])).toBe(false);
    expect(team([part(), sidekick, { ...sidekick, id: 't', label: 'Other' }])).toBe(false);
  });

  it('refuses two roles of one name, a review with nothing before it, and a backup that repeats the pick', () => {
    expect(team([part(), part({ id: 'b', label: 'BUILDER' })])).toBe(false);
    expect(team([part(), part({ label: 'Second' })])).toBe(false);
    expect(team([part({ reviews: { sendBacks: 2 } })])).toBe(false);
    expect(team([part(), part({ id: 'b', kind: 'reviewer', label: 'Reviewer', stage: 1, reviews: { sendBacks: 2 } })])).toBe(true);
    expect(team([part({ backups: [{ engine: 'codex', model: null }] })])).toBe(true);
    expect(team([part({ backups: [{ engine: 'claude', model: null }] })])).toBe(false);
  });
});
