import { describe, expect, it } from 'vitest';
import { newRole, withKind, type TeamDraft, type TeamRoleDraft } from '../src/teams/model';
import { addRole, canMove, dropRole, moveEarlier, moveLater, putAlone, putBeside, removeRole, sidekickOf, startHistory, stepHistory, stepsOf, teamFrom, withStyle } from '../src/teams/teamDraft';

// The moves behind the team editor. Whatever is done, the steps run from 0 with no gap.

const roles = (): TeamRoleDraft[] => {
  const out: TeamRoleDraft[] = [];
  for (const kind of ['researcher', 'planner', 'executor', 'reviewer'] as const) out.push(newRole(out, kind, 'claude'));
  return out;
};
/** r1 r2|r3 r4: the steps, with side by side roles joined. */
const line = (all: readonly TeamRoleDraft[]): string => stepsOf(all).map((step) => step.map((r) => r.id).join('|')).join(' ');
const noGap = (all: readonly TeamRoleDraft[]): boolean => {
  const steps = [...new Set(all.flatMap((r) => (r.stage === null ? [] : [r.stage])))].sort((a, b) => a - b);
  return steps.every((s, i) => s === i);
};

describe('the moves of a role', () => {
  it('earlier and later swap whole steps, and take a shared role out into a step of its own', () => {
    expect(line(moveEarlier(roles(), 'r3'))).toBe('r1 r3 r2 r4');
    expect(line(moveLater(roles(), 'r1'))).toBe('r2 r1 r3 r4');
    const shared = putBeside(roles(), 'r3');
    expect(line(shared)).toBe('r1 r2|r3 r4');
    expect(line(moveEarlier(shared, 'r3'))).toBe('r1 r3 r2 r4');
    expect(line(moveLater(shared, 'r2'))).toBe('r1 r3 r2 r4');
    // Past a shared step it goes as one step.
    expect(line(moveEarlier(shared, 'r4'))).toBe('r1 r4 r2|r3');
  });

  it('beside joins the step before, the first role the step after; alone leaves again', () => {
    expect(line(putBeside(roles(), 'r1'))).toBe('r2|r1 r3 r4');
    const three = putBeside(putBeside(roles(), 'r3'), 'r4');
    expect(line(three)).toBe('r1 r2|r3|r4');
    expect(line(putAlone(three, 'r3'))).toBe('r1 r2|r4 r3');
    expect(line(putAlone(roles(), 'r2'))).toBe('r1 r2 r3 r4');
  });

  it('does nothing where there is nowhere to go, and says so before', () => {
    const all = roles();
    expect(moveEarlier(all, 'r1')).toBe(all);
    expect(moveLater(all, 'r4')).toBe(all);
    expect(putAlone(all, 'r2')).toBe(all);
    const one = all.slice(0, 1);
    expect(putBeside(one, 'r1')).toBe(one);
    expect(moveLater(all, 'gone')).toBe(all);
    expect(canMove(all, 'r1')).toEqual({ earlier: false, later: true, beside: true, alone: false });
    expect(canMove(putBeside(all, 'r2'), 'r2')).toEqual({ earlier: true, later: true, beside: false, alone: true });
  });

  it('drag and buttons give the same draft', () => {
    const all = roles();
    expect(dropRole(all, 'r3', { before: 1 })).toEqual(moveEarlier(all, 'r3'));
    expect(dropRole(all, 'r1', { before: 2 })).toEqual(moveLater(all, 'r1'));
    expect(dropRole(all, 'r3', { beside: 'r2' })).toEqual(putBeside(all, 'r3'));
    const shared = putBeside(all, 'r3');
    expect(dropRole(shared, 'r3', { before: 2 })).toEqual(putAlone(shared, 'r3'));
    // Let go where it already is: the same draft, so there is nothing to undo.
    expect(dropRole(all, 'r2', { before: 1 })).toBe(all);
    expect(dropRole(all, 'r2', { before: 2 })).toBe(all);
    expect(dropRole(all, 'r2', { beside: 'r2' })).toBe(all);
    expect(dropRole(shared, 'r3', { beside: 'r2' })).toBe(shared);
  });

  it('adds at the end, removes without a gap, and keeps the sidekick in a place of its own', () => {
    let all = addRole(roles(), 'sidekick', 'claude');
    expect(sidekickOf(all)?.id).toBe('r5');
    expect(line(all)).toBe('r1 r2 r3 r4');
    // One sidekick at most.
    expect(addRole(all, 'sidekick', 'claude')).toBe(all);
    all = addRole(all, 'builder', 'codex');
    expect(line(all)).toBe('r1 r2 r3 r4 r6');
    all = removeRole(all, 'r2');
    expect(line(all)).toBe('r1 r3 r4 r6');
    while (all.length < 12) all = addRole(all, 'builder', 'codex');
    expect(addRole(all, 'builder', 'codex')).toBe(all);
  });

  it('never leaves a gap, whatever is done in whatever order', () => {
    let all = addRole(roles(), 'sidekick', 'claude');
    const moves = [moveEarlier, moveLater, putBeside, putAlone];
    let seed = 7;
    for (let n = 0; n < 400; n++) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      const move = moves[seed % 4] as (typeof moves)[number];
      all = move(all, `r${String((seed >> 8) % 6)}`);
      expect(noGap(all)).toBe(true);
      expect(all).toHaveLength(5);
    }
    expect(sidekickOf(all)?.stage).toBeNull();
  });

  it('a reviewer has nothing to send back in the first step, and gets it back when it moves on', () => {
    const [a, , , reviewer] = roles() as [TeamRoleDraft, TeamRoleDraft, TeamRoleDraft, TeamRoleDraft];
    const strict = { ...reviewer, reviews: { sendBacks: 4 } };
    const first = moveEarlier([a, { ...strict, stage: 1 }], 'r4');
    expect(first.find((r) => r.id === 'r4')?.reviews).toBeNull();
    expect(moveLater(first, 'r4').find((r) => r.id === 'r4')?.reviews).toEqual({ sendBacks: 2 });
    // One that never sends work back stays so.
    const never = roles().map((r) => (r.id === 'r4' ? { ...withKind(r, 'reviewer'), reviews: null } : r));
    expect(moveEarlier(never, 'r4').find((r) => r.id === 'r4')?.reviews).toBeNull();
  });
});

describe('ready-made teams', () => {
  it('gives the owner example: research, plan, execute, review and a fast sidekick, on what is ready', () => {
    const team = teamFrom('research', 'bot', 'claude', ['claude', 'codex']);
    expect(stepsOf(team.roles).map((s) => s.map((r) => [r.kind, r.engine]))).toEqual([[['researcher', 'codex']], [['planner', 'claude']], [['executor', 'claude']], [['reviewer', 'codex']]]);
    expect(sidekickOf(team.roles)).toMatchObject({ engine: 'claude', model: 'haiku' });
    // What takes over is another engine that is ready.
    expect(team.roles[1]?.backups).toEqual([{ engine: 'codex', model: null }]);
    expect(team.roles[0]?.backups).toEqual([{ engine: 'claude', model: null }]);
  });

  it('with one engine every role runs on it, with no backup', () => {
    const team = teamFrom('build', 'bot', 'claude', ['claude']);
    expect(team.roles.map((r) => [r.kind, r.engine, r.backups])).toEqual([['planner', 'claude', []], ['builder', 'claude', []], ['reviewer', 'claude', []]]);
  });

  it('compares up to three engines side by side, else three models of the one there is', () => {
    const three = teamFrom('compare', 'bot', 'claude', ['claude', 'codex', 'openai', 'gemini']);
    expect(three.style).toBe('compare');
    expect(stepsOf(three.roles).map((s) => s.map((r) => r.engine))).toEqual([['claude', 'codex', 'openai']]);
    expect(teamFrom('compare', 'bot', 'claude', ['claude']).roles.map((r) => r.model)).toEqual(['opus', 'sonnet', 'haiku']);
    expect(new Set(three.roles.map((r) => r.label)).size).toBe(3);
  });

  it('comparing puts the roles side by side; one that puts the answers together stays after them', () => {
    const draft: TeamDraft = teamFrom('build', 'bot', 'claude', ['claude']);
    expect(line(withStyle(draft, 'compare').roles)).toBe('r1|r2|r3');
    const merged = { ...draft, roles: addRole(draft.roles, 'merger', 'claude') };
    expect(line(withStyle(merged, 'compare').roles)).toBe('r1|r2|r3 r4');
    expect(withStyle(withStyle(draft, 'compare'), 'work').style).toBe('work');
  });
});

describe('undo', () => {
  const draft = teamFrom('build', 'bot', 'claude', ['claude']);
  const named = (name: string): TeamDraft => ({ ...draft, name });

  it('goes back and forward one change at a time; typing in one field is one change', () => {
    let h = startHistory(draft);
    h = stepHistory(h, { do: 'change', to: named('A'), as: 'name' });
    h = stepHistory(h, { do: 'change', to: named('AB'), as: 'name' });
    h = stepHistory(h, { do: 'change', to: { ...named('AB'), asks: 5 } });
    expect(h.past).toHaveLength(2);
    h = stepHistory(h, { do: 'undo' });
    expect(h.now).toEqual(named('AB'));
    h = stepHistory(h, { do: 'undo' });
    expect(h.now).toBe(draft);
    expect(stepHistory(h, { do: 'undo' })).toBe(h);
    h = stepHistory(h, { do: 'redo' });
    expect(h.now).toEqual(named('AB'));
    // A new change after an undo: what was undone is gone.
    h = stepHistory(h, { do: 'change', to: named('C') });
    expect(h.future).toEqual([]);
  });

  it('a draft that did not change adds no step', () => {
    const h = startHistory(draft);
    expect(stepHistory(h, { do: 'change', to: draft })).toBe(h);
  });

  it('what main saved takes the place of the draft without a step, and undo keeps the team it is; words typed while it saved stay', () => {
    let h = stepHistory(startHistory(draft), { do: 'change', to: named('A') });
    const sent = h.now;
    const typed = stepHistory(h, { do: 'change', to: named('AB') });
    h = stepHistory(h, { do: 'saved', from: sent, to: { ...named('A'), id: 'team' } });
    expect(h.now.id).toBe('team');
    expect(stepHistory(h, { do: 'undo' }).now).toEqual({ ...draft, id: 'team' });
    expect(stepHistory(typed, { do: 'saved', from: sent, to: { ...named('A'), id: 'team' } }).now).toEqual({ ...named('AB'), id: 'team' });
  });
});
