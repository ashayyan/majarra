/** Which of a team's roles may work, by each engine's own terms row and nothing else. */
import { API_ENGINES, BOT_ENGINES, type TeamRole } from '@majarra/shared';
import { describe, expect, it } from 'vitest';
import { checkEngineUse, enginePolicy } from '../../src/engines/engine-policy.js';
import { allowedPick, checkTeam } from '../../src/team/team-check.js';
import { role, rolesOf } from './team-roles.js';

const pick = (over: Partial<TeamRole>): TeamRole[] => rolesOf([role({ model: null, effort: null, ...over })]);

describe('checkTeam', () => {
  it("the team's answer equals checkEngineUse", () => {
    for (const engine of new Set([...BOT_ENGINES, ...API_ENGINES])) {
      for (const unattended of [false, true]) {
        for (const model of [null, 'gemini-3-pro', 'claude-opus']) {
          const problems = checkTeam(pick({ engine, model }), { unattended });
          const refused = checkEngineUse(engine, { unattended, model });
          if (refused !== null) expect(problems, `${engine} ${String(model)}`).toEqual([{ roleId: 'r1', code: refused, backup: null }]);
          else expect(problems.map((p) => p.code), `${engine} ${String(model)}`).toEqual(engine === 'devin' && model !== null ? ['ENGINE_MODEL_NOT_SELECTABLE'] : []);
        }
      }
    }
  });

  it('Devin with a model is ENGINE_MODEL_NOT_SELECTABLE', () => {
    expect(enginePolicy('devin')?.modelChoice).toBe('none');
    expect(checkTeam(pick({ engine: 'devin', model: 'swe-1' }), { unattended: false })).toEqual([{ roleId: 'r1', code: 'ENGINE_MODEL_NOT_SELECTABLE', backup: null }]);
    expect(checkTeam(pick({ engine: 'devin' }), { unattended: false })).toEqual([]);
  });

  it('says where the model comes from: any, what the agent offers, or none', () => {
    expect(['claude', 'openai', 'codex'].map((e) => enginePolicy(e)?.modelChoice)).toEqual(['any', 'any', 'any']);
    expect(['antigravity', 'cursor', 'grok', 'copilot', 'opencode'].map((e) => enginePolicy(e)?.modelChoice)).toEqual(['agent', 'agent', 'agent', 'agent', 'agent']);
  });

  it('names the first backup that may take the role, and only that one', () => {
    const backups: TeamRole['backups'] = [{ engine: 'codex', model: null }, { engine: 'claude', model: 'sonnet' }];
    expect(checkTeam(pick({ engine: 'antigravity', backups }), { unattended: true })).toEqual([{ roleId: 'r1', code: 'ENGINE_NOT_UNATTENDED', backup: 1 }]);
    expect(checkTeam(pick({ engine: 'antigravity', backups: backups.slice(0, 1) }), { unattended: true })).toEqual([{ roleId: 'r1', code: 'ENGINE_NOT_UNATTENDED', backup: null }]);
    expect(checkTeam(pick({ engine: 'antigravity', backups }), { unattended: false })).toEqual([]);
  });

  it('gives what a role may run on: its own pick, else a backup without the effort, with the allowed backups left', () => {
    const [main] = pick({ engine: 'codex', model: null, effort: 'max', backups: [{ engine: 'claude', model: 'sonnet' }, { engine: 'cursor', model: null }] }) as [TeamRole];
    expect(allowedPick(main, { unattended: false })).toEqual({ engine: 'codex', model: null, effort: 'max', backups: main.backups, code: null });
    expect(allowedPick(main, { unattended: true })).toEqual({ engine: 'claude', model: 'sonnet', effort: null, backups: [], code: 'ENGINE_NOT_UNATTENDED' });
    expect(allowedPick({ ...main, backups: main.backups.slice(1) }, { unattended: true })).toBeNull();
  });

  it('no answer ever suggests another account or a key found on the PC', () => {
    for (const engine of BOT_ENGINES) {
      for (const problem of checkTeam(pick({ engine, model: 'x', backups: [{ engine: 'claude', model: 'y' }] }), { unattended: true })) {
        // A role, a reason from the terms row and a backup the person chose: there is no field for more.
        expect(Object.keys(problem).sort()).toEqual(['backup', 'code', 'roleId']);
      }
    }
  });
});
