import type { MessageKey } from '../i18n';
import type { EngineErrorCode } from './chatState';

/**
 * Why a run stopped, in plain words, by its code. The chat and the ask bar both say it this way;
 * the engine's own message is never shown (it may quote paths, tokens or another language).
 */
export const RUN_ERROR_COPY: Record<EngineErrorCode, MessageKey> = {
  AUTH_REQUIRED: 'runErrAuth',
  RATE_LIMITED: 'runErrRateLimited',
  NETWORK: 'runErrNetwork',
  ENGINE_CRASHED: 'runErrCrashed',
  INVALID_OUTPUT: 'runErrInvalidOutput',
  TEAM_LIMIT: 'runErrTeamLimit',
  TEAM_REFUSED: 'runErrTeamRefused',
  UNKNOWN: 'runErrUnknown',
};
