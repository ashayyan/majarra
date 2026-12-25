import type { MessageKey } from '../i18n';
import type { BoardProblem } from './api';

/** Why a step did not happen, and what to do instead. */
export const PROBLEM_KEYS: Readonly<Record<BoardProblem, MessageKey>> = {
  gone: 'boardProblemGone',
  name_taken: 'boardProblemNameTaken',
  full: 'boardProblemFull',
  too_large: 'boardProblemTooLarge',
  changed: 'boardProblemChanged',
  nothing: 'boardProblemNothing',
  no_tools: 'boardProblemNoTools',
  no_chat: 'boardProblemNoChat',
  secret: 'keyOutToSave',
  failed: 'boardProblemFailed',
};
