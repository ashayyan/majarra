import { describe, expect, it } from 'vitest';
import { IPC_CHANNEL_NAMES } from '../src/channels.js';
import { ipcRequestSchemas } from '../src/ipc.js';
import {
  TEAM_PACK_TEXT_MAX,
  TEAM_ROLES_MAX,
  effortLevels,
  engineEffort,
  modelTeamRequestSchemas,
  modelTeamResponseSchemas,
  oldTeamRoleSchema,
  readTeamPack,
  readTeamRoles,
  teamDraftSchema,
  teamPackSchema,
} from '../src/model-team.js';

const bot = '00000000-0000-4000-8000-000000000001';
/** A role as it was saved before version 60. */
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

  it('every team channel is listed with a request and a response schema', () => {
    for (const name of Object.keys(modelTeamRequestSchemas)) {
      expect(IPC_CHANNEL_NAMES).toContain(name);
      expect(ipcRequestSchemas).toHaveProperty(name);
      expect(modelTeamResponseSchemas).toHaveProperty(name);
    }
  });
});

/** A role as the person designs it. */
const part = (over: Record<string, unknown> = {}) => ({
  id: 'a', kind: 'builder', label: 'Builder', part: null, botId: null, engine: 'claude', model: null, effort: null, stage: 0, reviews: null, backups: [], capUsd: null, minutes: null, ...over,
});
const sidekick = part({ id: 's', kind: 'sidekick', label: 'Quick one', stage: null });
const team = (roles: unknown[], over: Record<string, unknown> = {}) => teamDraftSchema.safeParse({ name: 'Ship it', botId: bot, style: 'work', quick: false, asks: 10, roles, ...over }).success;

describe('a team as the person designs it', () => {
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

  it('is what team.save and team.estimate take', () => {
    const draft = { name: 'Ship it', botId: bot, style: 'work', quick: false, asks: 10, roles: [part()] };
    const save = modelTeamRequestSchemas['team.save'];
    expect(save.safeParse(draft).success).toBe(true);
    expect(save.safeParse({ ...draft, name: ' ' }).success).toBe(false);
    expect(save.safeParse({ ...draft, roles: [role(), role({ kind: 'reviewer' })] }).success).toBe(false);
    const estimate = modelTeamRequestSchemas['team.estimate'];
    expect(estimate.safeParse({ roles: [part()] }).success).toBe(true);
    expect(estimate.safeParse({ roles: [] }).success).toBe(false);
    expect(estimate.safeParse({ roles: Array.from({ length: TEAM_ROLES_MAX + 1 }, () => part()) }).success).toBe(false);
  });

  it('a pack carries no bot and no unknown field', () => {
    const pack = { format: 'majarra.team-pack', version: 2, name: 'T', style: 'work', quick: false, asks: 10, roles: [part()] };
    expect(teamPackSchema.safeParse(pack).success).toBe(true);
    expect(teamPackSchema.safeParse({ ...pack, botId: bot }).success).toBe(false);
    expect(teamPackSchema.safeParse({ ...pack, roles: [part({ apiKey: 'x' })] }).success).toBe(false);
    expect(teamPackSchema.safeParse({ ...pack, roles: [part({ stage: 1 })] }).success).toBe(false);
  });

  it("a role's bot stays with the person: a pack that names one is refused", () => {
    const pack = { format: 'majarra.team-pack', version: 2, name: 'T', style: 'work', quick: false, asks: 10, roles: [part({ botId: bot })] };
    expect(teamPackSchema.safeParse(pack).success).toBe(false);
  });

  it('twelve roles with a 500 character part each fit the pack text and column limits', () => {
    const roles = Array.from({ length: TEAM_ROLES_MAX }, (_, i) =>
      part({
        id: `longroleid${String(i).padStart(2, '0')}`,
        kind: 'custom',
        label: `${String(i).padStart(2, '0')}${'"'.repeat(38)}`,
        part: 'x\n"y'.repeat(125),
        engine: 'antigravity',
        model: `gemini-${'m'.repeat(93)}`,
        stage: i,
        reviews: i === 0 ? null : { sendBacks: 5 },
        backups: [{ engine: 'openai', model: 'n'.repeat(100) }, { engine: 'openai', model: 'o'.repeat(100) }],
        capUsd: 99.99,
        minutes: 240,
      }),
    );
    const draft = teamDraftSchema.parse({ name: 'n'.repeat(60), botId: bot, style: 'compare', quick: false, asks: 30, roles });
    expect(JSON.stringify(draft.roles).length).toBeLessThanOrEqual(20_000);
    expect(Math.max(...draft.roles.map((r) => JSON.stringify(r).length))).toBeLessThanOrEqual(4_000);
    const pack = { format: 'majarra.team-pack', version: 2, name: draft.name, style: draft.style, quick: false, asks: 30, roles };
    expect(JSON.stringify(pack, null, 2).length).toBeLessThanOrEqual(TEAM_PACK_TEXT_MAX);
    // Characters that a file writes as six are not words; a part holds none.
    expect(team([part({ part: 'a\u0001' })])).toBe(false);
    expect(team([part({ part: 'a\ud800' })])).toBe(false);
    expect(team([part({ part: 'one\n\ttwo' })])).toBe(true);
  });
});

describe('a team that was saved before', () => {
  const old = (over: Record<string, unknown> = {}) => role({ kind: 'builder', engine: 'openai', model: 'gpt-x', effort: null, capUsd: null, ...over });

  it('reads an old two to five role team in the same order', () => {
    const roles = readTeamRoles([role(), role({ kind: 'researcher' }), old(), role({ kind: 'custom', label: 'Translator' }), role({ kind: 'reviewer' })]);
    expect(roles?.map((r) => [r.id, r.stage, r.kind, r.label])).toEqual([
      ['r1', 0, 'planner', 'Planner'],
      ['r2', 1, 'researcher', 'Researcher'],
      ['r3', 2, 'builder', 'Builder'],
      ['r4', 3, 'custom', 'Translator'],
      ['r5', 4, 'reviewer', 'Reviewer'],
    ]);
    expect(roles?.map((r) => r.reviews)).toEqual([null, null, null, null, { sendBacks: 2 }]);
    expect(roles?.[0]).toMatchObject({ engine: 'claude', model: 'opus', effort: 'high', botId: null, part: null, backups: [], minutes: null });
    // What it reads is a team the person can save again.
    expect(team(roles ?? [])).toBe(true);
  });

  it('gives the send-backs to the last reviewer, and to none that has nothing before it', () => {
    const reviews = (kinds: string[]) => readTeamRoles(kinds.map((kind) => role({ kind })))?.map((r) => r.reviews);
    expect(reviews(['planner', 'reviewer', 'builder', 'reviewer'])).toEqual([null, null, null, { sendBacks: 2 }]);
    expect(reviews(['planner', 'reviewer', 'builder'])).toEqual([null, { sendBacks: 2 }, null]);
    expect(reviews(['reviewer', 'builder'])).toEqual([null, null]);
  });

  it('numbers two unnamed Builders', () => {
    expect(readTeamRoles([old(), old(), old()])?.map((r) => r.label)).toEqual(['Builder', 'Builder 2', 'Builder 3']);
    const long = 'x'.repeat(40);
    expect(readTeamRoles([role({ kind: 'custom', label: long }), role({ kind: 'custom', label: long.toUpperCase() })])?.map((r) => r.label)).toEqual([long, `${'X'.repeat(38)} 2`]);
    expect(readTeamRoles([role({ kind: 'custom', label: 'Builder 2' }), old(), old()])?.map((r) => r.label)).toEqual(['Builder 2', 'Builder', 'Builder 3']);
  });

  it('keeps an old money cap on a plan role', () => {
    expect(readTeamRoles([role({ capUsd: 0.5 }), old()])?.[0]).toMatchObject({ engine: 'claude', capUsd: 0.5 });
  });

  it('returns null for a role it cannot read, never a shorter team', () => {
    expect(readTeamRoles([role(), role({ engine: 'gone' })])).toBeNull();
    expect(readTeamRoles([part(), part({ id: 'b', label: 'B', engine: 'gone' })])).toBeNull();
    expect(readTeamRoles([role(), part()])).toBeNull();
    expect(readTeamRoles([])).toBeNull();
    expect(readTeamRoles('[]')).toBeNull();
    expect(readTeamRoles(null)).toBeNull();
  });

  it('reads the new shape as it is', () => {
    const roles = [part({ part: 'Write it' }), sidekick];
    expect(readTeamRoles(roles)).toEqual(roles);
  });

  it('a version 1 pack reads as a team, a version 3 pack does not', () => {
    const pack = { format: 'majarra.team-pack', version: 1, name: 'T', roles: [role(), role({ kind: 'reviewer' })] };
    expect(readTeamPack(pack)).toMatchObject({ version: 2, name: 'T', style: 'work', quick: false, asks: 10, roles: [{ label: 'Planner' }, { label: 'Reviewer', stage: 1 }] });
    expect(readTeamPack({ ...pack, roles: [role()] })).toBeNull();
    expect(readTeamPack({ ...pack, version: 3 })).toBeNull();
    expect(readTeamPack({ ...pack, botId: bot })).toBeNull();
    expect(readTeamPack({ format: 'majarra.team-pack', version: 2, name: 'T', style: 'work', quick: false, asks: 10, roles: [part()] })).toMatchObject({ roles: [{ id: 'a' }] });
  });
});
