import { describe, expect, it } from 'vitest';
import { IPC_CHANNEL_NAMES } from '../src/channels.js';
import { ipcRequestSchemas } from '../src/ipc.js';
import {
  TEAM_ROLES_MAX,
  effortLevels,
  engineEffort,
  modelTeamRequestSchemas,
  modelTeamResponseSchemas,
  teamPackSchema,
  teamRoleSchema,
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
    expect(teamRoleSchema.safeParse(role()).success).toBe(true);
    expect(teamRoleSchema.safeParse(role({ kind: 'custom', label: '' })).success).toBe(false);
    expect(teamRoleSchema.parse(role({ kind: 'custom', label: ' Translator ' })).label).toBe('Translator');
    expect(teamRoleSchema.safeParse(role({ engine: 'copilot', effort: 'low' })).success).toBe(false);
    expect(teamRoleSchema.safeParse(role({ engine: 'openai', effort: 'max' })).success).toBe(false);
    expect(teamRoleSchema.safeParse(role({ engine: 'copilot', effort: null })).success).toBe(true);
    expect(teamRoleSchema.safeParse(role({ capUsd: 0 })).success).toBe(false);
    expect(teamRoleSchema.safeParse(role({ capUsd: 101 })).success).toBe(false);
    expect(teamRoleSchema.safeParse(role({ model: '--danger' })).success).toBe(false);
    expect(teamRoleSchema.safeParse(role({ label: 'a\nb' })).success).toBe(false);
  });

  it('takes 2 to 5 roles on save and estimate', () => {
    const save = modelTeamRequestSchemas['team.save'];
    expect(save.safeParse({ name: 'Ship it', botId: bot, roles: [role(), role({ kind: 'reviewer' })] }).success).toBe(true);
    expect(save.safeParse({ name: 'Ship it', botId: bot, roles: [role()] }).success).toBe(false);
    expect(save.safeParse({ name: 'x', botId: bot, roles: Array.from({ length: TEAM_ROLES_MAX + 1 }, () => role()) }).success).toBe(false);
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
