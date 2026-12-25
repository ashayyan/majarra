import type { BotEngineChoice } from '../bridge';
import { engineName } from '../bots/engineNames';
import { CHAT_MODELS, MODEL_KEYS, type ChatModel } from '../chat/ChatPicks';
import { fillTemplate } from '../galaxy/model';
import type { MessageKey } from '../i18n';
import type { RoleProblemCode, RoleRefusal } from './api';
import type { EngineFacts, EngineState } from './engineFacts';
import { KIND_TEXT, roleLabel, roleProblems, type TeamEffort, type TeamProblem, type TeamRoleDraft, type TeamRoleKind } from './model';

export type T = (key: MessageKey) => string;

export const PART_TEXT: Readonly<Record<TeamRoleKind, MessageKey>> = {
  planner: 'teamPartPlanner',
  builder: 'teamPartBuilder',
  executor: 'teamPartExecutor',
  reviewer: 'teamPartReviewer',
  researcher: 'teamPartResearcher',
  merger: 'teamPartMerger',
  sidekick: 'teamPartSidekick',
  custom: 'teamPartCustom',
};
export const EFFORT_TEXT: Readonly<Record<TeamEffort, MessageKey>> = {
  low: 'teamEffortLow',
  medium: 'teamEffortMedium',
  high: 'teamEffortHigh',
  max: 'teamEffortMax',
};
export const PROBLEM_TEXT: Readonly<Record<TeamProblem, MessageKey>> = {
  nameBlank: 'teamProblemName',
  botMissing: 'teamProblemBot',
  labelBlank: 'teamProblemLabel',
  modelInvalid: 'teamProblemModel',
  capInvalid: 'teamProblemCap',
};
export const ENGINE_STATE_TEXT: Readonly<Record<Exclude<EngineState, 'unknown' | 'ready'>, MessageKey>> = {
  signedOut: 'teamEngineSignedOut',
  noKey: 'teamEngineNoKey',
  notFound: 'teamEngineNotFound',
};
const STATE_SAYS: Readonly<Record<Exclude<EngineState, 'unknown' | 'ready'>, MessageKey>> = {
  signedOut: 'teamSaysSignedOut',
  noKey: 'teamSaysNoKey',
  notFound: 'teamSaysNotFound',
};
const REFUSED_SAYS: Readonly<Record<RoleProblemCode, MessageKey>> = {
  ENGINE_MODEL_NOT_ALLOWED: 'teamSaysModel',
  ENGINE_NOT_UNATTENDED: 'teamSaysAlone',
  ENGINE_TERMS_NOT_CHECKED: 'teamSaysTerms',
  ENGINE_MODEL_NOT_SELECTABLE: 'teamSaysOwnModel',
};

export const roleName = (t: T, r: Pick<TeamRoleDraft, 'kind' | 'label'>): string => roleLabel(r) ?? t(KIND_TEXT[r.kind]);

/** "Opus", "gemini-3-pro"; nothing for the engine's own default. */
export function modelName(t: T, model: string | null): string {
  const id = model?.trim() ?? '';
  return id !== '' && (CHAT_MODELS as readonly string[]).includes(id) ? t(MODEL_KEYS[id as ChatModel]) : id;
}

/** "Claude Code, Opus": what a role runs on. */
export const runsOn = (t: T, pick: { engine: string; model: string | null }): string => [engineName(pick.engine), modelName(t, pick.model)].filter(Boolean).join(', ');

/** Why an engine or model is refused, as main's code says it. */
export function refusedWords(t: T, code: RoleProblemCode, engine: string): string {
  return fillTemplate(t(code === 'ENGINE_MODEL_NOT_ALLOWED' && engine === 'antigravity' ? 'teamSaysGemini' : REFUSED_SAYS[code]), { engine: engineName(engine) });
}

export interface RoleNote {
  /** bad: the team can't be saved so. warn: it can't start so. hint: good to know. */
  tone: 'bad' | 'warn' | 'hint';
  text: string;
}

/** The one thing to know about a role now, the worst first, and what is used instead. */
export function roleNote(
  t: T,
  role: TeamRoleDraft,
  { facts, here, away, backups, tried }: { facts: EngineFacts; here: readonly RoleRefusal[]; away: readonly RoleRefusal[]; backups: ReadonlyMap<string, RoleProblemCode>; tried: boolean },
): RoleNote | null {
  const own = tried ? roleProblems(role)[0] : undefined;
  if (own) return { tone: 'bad', text: t(PROBLEM_TEXT[own]) };
  const refusal = here.find((p) => p.roleId === role.id);
  if (refusal) return { tone: 'bad', text: refusedWords(t, refusal.code, role.engine) };
  const badBackup = role.backups.find((b) => backups.has(pickKey(b)));
  if (badBackup) return { tone: 'bad', text: fillTemplate(t('teamSaysBackup'), { why: refusedWords(t, backups.get(pickKey(badBackup)) as RoleProblemCode, badBackup.engine) }) };
  const { state } = facts[role.engine];
  if (state !== 'ready' && state !== 'unknown') {
    const backup = role.backups.find((b) => facts[b.engine].state === 'ready');
    const says = fillTemplate(t(STATE_SAYS[state]), { engine: engineName(role.engine) });
    return { tone: 'warn', text: `${says} ${backup ? fillTemplate(t('teamSaysTakesOver'), { backup: runsOn(t, backup) }) : t('teamSaysSetUp')}` };
  }
  const alone = away.find((p) => p.roleId === role.id);
  if (!alone) return null;
  const backup = alone.backup === null ? undefined : role.backups[alone.backup];
  return {
    tone: 'hint',
    text: `${refusedWords(t, alone.code, role.engine)} ${backup ? fillTemplate(t('teamSaysTakesOverAway'), { backup: runsOn(t, backup) }) : t('teamSaysAddBackupAway')}`,
  };
}

/** One engine and model, as a key. */
export const pickKey = (p: { engine: BotEngineChoice; model: string | null }): string => `${p.engine}/${p.model ?? ''}`;
