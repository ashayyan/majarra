/**
 * The team editor's draft: its steps, the moves of a role between them, the ready-made teams and the
 * way back. All pure. A drag and the buttons end in the same move (`dropRole`), and whatever is done
 * the steps run from 0 with no gap.
 */
import type { BotEngineChoice } from '../bridge';
import { translate, type MessageKey } from '../i18n';
import { effortLevels, newRole, REVIEW_DEFAULT, TEAM_ASKS_DEFAULT, type TeamDraft, type TeamEffort, type TeamRoleDraft, type TeamRoleKind, type TeamStyle } from './model';

export const TEAM_ROLES_MAX = 12;

/** Where a role is let go: in a step of its own before step `before` (the number of steps: after them all), or in the step of another role. */
export type DropAt = { before: number } | { beside: string };

export const sidekickOf = (roles: readonly TeamRoleDraft[]): TeamRoleDraft | undefined => roles.find((r) => r.kind === 'sidekick');

/** The roles step by step, those of one step side by side. The sidekick is in none. */
export function stepsOf<R extends { stage: number | null }>(roles: readonly R[]): R[][] {
  const steps = new Map<number, R[]>();
  for (const r of roles) if (r.stage !== null) steps.set(r.stage, [...(steps.get(r.stage) ?? []), r]);
  return [...steps].sort(([a], [b]) => a - b).map(([, step]) => step);
}

/** The roles as the steps say. A reviewer in the first step has nothing to send back, and may again once it moves on. */
function arranged(steps: readonly (readonly TeamRoleDraft[])[], sidekick: TeamRoleDraft | undefined): TeamRoleDraft[] {
  const placed = steps
    .filter((step) => step.length > 0)
    .flatMap((step, stage) =>
      step.map((r) => {
        const back = r.stage === 0 && r.kind === 'reviewer' ? { ...REVIEW_DEFAULT } : r.reviews;
        return { ...r, stage, reviews: stage === 0 ? null : back };
      }),
    );
  return sidekick ? [...placed, sidekick] : placed;
}

export function addRole(roles: readonly TeamRoleDraft[], kind: TeamRoleKind, engine: BotEngineChoice): TeamRoleDraft[] {
  const sidekick = sidekickOf(roles);
  if (roles.length >= TEAM_ROLES_MAX || (kind === 'sidekick' && sidekick)) return roles as TeamRoleDraft[];
  const role = newRole(roles, kind, engine);
  return kind === 'sidekick' ? arranged(stepsOf(roles), { ...role, stage: null }) : arranged([...stepsOf(roles), [role]], sidekick);
}

export function removeRole(roles: readonly TeamRoleDraft[], id: string): TeamRoleDraft[] {
  const left = roles.filter((r) => r.id !== id);
  return arranged(stepsOf(left), sidekickOf(left));
}

export function dropRole(roles: readonly TeamRoleDraft[], id: string, at: DropAt): TeamRoleDraft[] {
  const same = roles as TeamRoleDraft[];
  const steps = stepsOf(roles);
  const from = steps.findIndex((step) => step.some((r) => r.id === id));
  const role = steps[from]?.find((r) => r.id === id);
  if (!role) return same;
  const rest = steps.map((step) => step.filter((r) => r.id !== id));
  if ('beside' in at) {
    const to = steps.findIndex((step) => step.some((r) => r.id === at.beside));
    if (to < 0 || to === from) return same;
    return arranged(rest.map((step, i) => (i === to ? [...step, role] : step)), sidekickOf(roles));
  }
  const alone = steps[from]?.length === 1;
  if (alone && (at.before === from || at.before === from + 1)) return same;
  return arranged([...rest.slice(0, at.before), [role], ...rest.slice(at.before)], sidekickOf(roles));
}

/** Where the role stands: its step, how many steps there are, and whether it has that step to itself. */
function standing(roles: readonly TeamRoleDraft[], id: string): { step: number; last: number; alone: boolean } | null {
  const steps = stepsOf(roles);
  const step = steps.findIndex((s) => s.some((r) => r.id === id));
  return step < 0 ? null : { step, last: steps.length - 1, alone: steps[step]?.length === 1 };
}

/** The moves that would change something now. */
export function canMove(roles: readonly TeamRoleDraft[], id: string): Record<'earlier' | 'later' | 'beside' | 'alone', boolean> {
  const at = standing(roles, id);
  if (!at) return { earlier: false, later: false, beside: false, alone: false };
  return { earlier: !at.alone || at.step > 0, later: !at.alone || at.step < at.last, beside: at.alone && at.last > 0, alone: !at.alone };
}

/** A step earlier; from a shared step, into one of its own just before it. */
export function moveEarlier(roles: readonly TeamRoleDraft[], id: string): TeamRoleDraft[] {
  const at = standing(roles, id);
  if (!at || !canMove(roles, id).earlier) return roles as TeamRoleDraft[];
  return dropRole(roles, id, { before: at.alone ? at.step - 1 : at.step });
}

/** A step later; from a shared step, into one of its own just after it. */
export function moveLater(roles: readonly TeamRoleDraft[], id: string): TeamRoleDraft[] {
  const at = standing(roles, id);
  if (!at || !canMove(roles, id).later) return roles as TeamRoleDraft[];
  return dropRole(roles, id, { before: at.alone ? at.step + 2 : at.step + 1 });
}

/** Into the step before; the first role goes into the step after. */
export function putBeside(roles: readonly TeamRoleDraft[], id: string): TeamRoleDraft[] {
  const at = standing(roles, id);
  const beside = at?.alone ? stepsOf(roles)[at.step === 0 ? 1 : at.step - 1]?.[0] : undefined;
  return beside ? dropRole(roles, id, { beside: beside.id }) : (roles as TeamRoleDraft[]);
}

/** Out of a shared step, into one of its own just after it. */
export const putAlone = (roles: readonly TeamRoleDraft[], id: string): TeamRoleDraft[] => (canMove(roles, id).alone ? moveLater(roles, id) : (roles as TeamRoleDraft[]));

/** Comparing starts with several answers to one message: a line of roles goes side by side, what puts the answers together after them. */
export function withStyle(draft: TeamDraft, style: TeamStyle): TeamDraft {
  const steps = stepsOf(draft.roles);
  if (style === 'work' || (steps[0]?.length ?? 0) > 1) return { ...draft, style };
  const placed = steps.flat();
  const mergers = placed.filter((r) => r.kind === 'merger');
  return { ...draft, style, roles: arranged([placed.filter((r) => r.kind !== 'merger'), ...mergers.map((r) => [r])], sidekickOf(draft.roles)) };
}

// ---------- Ready-made teams ----------

export const TEAM_PRESETS = Object.freeze(['research', 'build', 'compare'] as const);
export type TeamPreset = (typeof TEAM_PRESETS)[number];
export const PRESET_TEXT: Readonly<Record<TeamPreset, { name: MessageKey; about: MessageKey }>> = {
  research: { name: 'teamPresetResearch', about: 'teamPresetResearchAbout' },
  build: { name: 'teamPresetBuild', about: 'teamPresetBuildAbout' },
  compare: { name: 'teamPresetCompare', about: 'teamPresetCompareAbout' },
};
const COMPARED_MAX = 3;
const CLAUDE_MODELS = ['opus', 'sonnet', 'haiku'] as const;

const blank = (botId: string): TeamDraft => ({ id: null, name: '', botId, style: 'work', quick: false, asks: TEAM_ASKS_DEFAULT, roles: [] });

/** A team of the person's own from the start: one role, and the rest is theirs to add. */
export const blankTeam = (botId: string, engine: BotEngineChoice): TeamDraft => ({ ...blank(botId), roles: addRole([], 'builder', engine) });

/** A ready-made team on the engines that are ready, `engine` first; a role's backup is another of them. */
export function teamFrom(preset: TeamPreset, botId: string, engine: BotEngineChoice, ready: readonly BotEngineChoice[]): TeamDraft {
  const own = ready.includes(engine) ? engine : (ready[0] ?? engine);
  const engines = [own, ...ready.filter((e) => e !== own)];
  const other = engines[1] ?? own;
  let roles: TeamRoleDraft[] = [];
  const add = (kind: TeamRoleKind, on: BotEngineChoice, effort: TeamEffort | null, more: Partial<TeamRoleDraft> = {}) => {
    const backup = on === own ? other : own;
    const role = { ...newRole(roles, kind, on, effort !== null && effortLevels(on).includes(effort) ? effort : null), backups: backup === on ? [] : [{ engine: backup, model: null }], ...more };
    roles = [...roles, kind === 'sidekick' ? { ...role, stage: null } : role];
  };
  const claude = (on: BotEngineChoice, model: string) => (on === 'claude' ? { model } : {});
  switch (preset) {
    case 'research':
      add('researcher', other, 'medium');
      add('planner', own, 'high', claude(own, 'opus'));
      add('executor', own, 'medium', claude(own, 'sonnet'));
      add('reviewer', other, 'high');
      add('sidekick', own, 'low', claude(own, 'haiku'));
      break;
    case 'build':
      add('planner', own, 'high');
      add('builder', other, 'medium');
      add('reviewer', own, 'high');
      break;
    case 'compare': {
      const picks = engines.length > 1 ? engines.slice(0, COMPARED_MAX).map((e) => ({ on: e, model: '' })) : CLAUDE_MODELS.map((m) => ({ on: own, model: own === 'claude' ? m : '' }));
      picks.forEach(({ on, model }, i) => add('custom', on, null, { model, label: translate('teamAnswerN').replace('{n}', String(i + 1)), stage: 0, backups: [] }));
    }
  }
  return { ...blank(botId), name: translate(PRESET_TEXT[preset].name), style: preset === 'compare' ? 'compare' : 'work', roles };
}

// ---------- Undo ----------

const STEPS_KEPT = 100;

export interface TeamHistory {
  now: TeamDraft;
  past: readonly TeamDraft[];
  future: readonly TeamDraft[];
  /** The field the last change was typed in. */
  as: string | null;
}

export type HistoryStep =
  /** `as`: changes one after another in the same field are one step. */
  | { do: 'change'; to: TeamDraft; as?: string }
  | { do: 'undo' }
  | { do: 'redo' }
  /** What main kept of `from`: no step of the person's, and every step is of that team from now on. What was typed meanwhile stays. */
  | { do: 'saved'; from: TeamDraft; to: TeamDraft };

export const startHistory = (now: TeamDraft): TeamHistory => ({ now, past: [], future: [], as: null });

export function stepHistory(h: TeamHistory, step: HistoryStep): TeamHistory {
  switch (step.do) {
    case 'change': {
      if (step.to === h.now) return h;
      const sameField = step.as !== undefined && step.as === h.as;
      return { now: step.to, past: sameField ? h.past : [...h.past, h.now].slice(-STEPS_KEPT), future: [], as: step.as ?? null };
    }
    case 'undo': {
      const now = h.past.at(-1);
      return now ? { now, past: h.past.slice(0, -1), future: [h.now, ...h.future], as: null } : h;
    }
    case 'redo': {
      const [now, ...future] = h.future;
      return now ? { now, past: [...h.past, h.now], future, as: null } : h;
    }
    case 'saved': {
      const owned = (d: TeamDraft): TeamDraft => ({ ...d, id: step.to.id });
      return { now: h.now === step.from ? step.to : owned(h.now), past: h.past.map(owned), future: h.future.map(owned), as: null };
    }
  }
}
