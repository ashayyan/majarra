import type { MessageKey } from '../i18n';
import type { SkillProblem } from './api';

/** Why a skill could not be kept, in the person's words. */
export const PROBLEM_TEXT: Readonly<Record<SkillProblem, MessageKey>> = {
  name: 'skillProblemName',
  description: 'skillProblemDescription',
  steps: 'skillProblemSteps',
  too_long: 'skillProblemTooLong',
  secret: 'skillProblemSecret',
  too_many: 'skillProblemTooMany',
  bot: 'skillProblemBot',
};
