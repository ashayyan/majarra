import path from 'node:path';
import type { LearnProposal, LearnReview } from '@majarra/core';
import { DEFAULT_LEARN_SETTINGS, LEARN_KEEP_PROBLEMS, type LearnKeepResponse, type LearnProposalView, type LearnState } from '@majarra/shared';
import { SETTINGS_FILE_NAME, readSettingsFile, writeSettingsKey } from './settings-file.js';

/**
 * P8-B2: the learning loop's switch and its proposals, as the renderer sees them. The review
 * itself is a background job (core's LearnReview); here main lists what waits, and keeps or
 * discards a proposal on the person's press. Only main writes memory or skills, and only then.
 */

const KEY = 'learning';
/** Most proposals sent to the renderer at once (core keeps at most LEARN_PENDING_MAX waiting). */
const LIST_MAX = 100;

export interface LearnSettingsFile {
  review(): boolean;
  setReview(on: boolean): void;
}

/** The learning switch, in settings.json under `learning`. On unless the person turned it off. */
export function openLearnSettings(dataDir: string): LearnSettingsFile {
  const file = path.join(dataDir, SETTINGS_FILE_NAME);
  const saved = readSettingsFile(file)?.[KEY];
  const record = typeof saved === 'object' && saved !== null ? (saved as Record<string, unknown>) : {};
  let review = typeof record.review === 'boolean' ? record.review : DEFAULT_LEARN_SETTINGS.review;
  return {
    review: () => review,
    setReview(on) {
      review = on;
      writeSettingsKey(dataDir, file, KEY, { review });
    },
  };
}

export interface LearnServiceDeps {
  readonly review: Pick<LearnReview, 'list' | 'keep' | 'discard' | 'get'>;
  readonly settings: LearnSettingsFile;
  /** A bot's name for the card, or null when it is gone. */
  readonly botName: (botId: string) => string | null;
  /** Whether a skill of this name already exists for this bot (or shared, for null). */
  readonly skillExists: (name: string, botId: string | null) => boolean;
  /** P8-B1: a current memory fact's text, for what a replace or archive changes; null when gone. */
  readonly factText?: (id: string) => string | null;
  /**
   * P8-B3: list a chat's tools again before a skill from it is kept, so its dry run sees the
   * bot's tools as they are now (after a restart nothing is remembered). Errors are ignored.
   */
  readonly refreshTools?: (threadId: string) => Promise<void>;
  /** Told after a proposal is kept (codes only: the kind). */
  readonly log?: (entry: { event: 'learn-kept' | 'learn-discarded'; kind?: 'memory' | 'skill' }) => void;
}

export interface LearnService {
  state(): LearnState;
  setReview(on: boolean): LearnState;
  keep(id: string, text?: string): Promise<LearnKeepResponse>;
  discard(id: string): { discarded: boolean };
}

const PROBLEMS: ReadonlySet<string> = new Set(LEARN_KEEP_PROBLEMS);

export function createLearnService(deps: LearnServiceDeps): LearnService {
  const view = (p: LearnProposal): LearnProposalView => ({
    id: p.id,
    kind: p.kind,
    scope: p.kind === 'memory' ? p.scope : null,
    botName: p.botId === null ? null : deps.botName(p.botId),
    text: p.text,
    skillName: p.skillName,
    skillSteps: p.skillBody,
    updatesSkill: p.kind === 'skill' && p.skillName !== null && deps.skillExists(p.skillName, p.botId),
    threadId: p.threadId,
    createdAt: p.createdAt,
    action: p.action,
    before: p.targetId === null ? null : (deps.factText?.(p.targetId) ?? null),
    outside: p.outside,
  });
  const state = (): LearnState => ({
    review: deps.settings.review(),
    proposals: deps.review.list().slice(0, LIST_MAX).map(view),
  });
  return {
    state,
    setReview(on) {
      deps.settings.setReview(on);
      return state();
    },
    async keep(id, text) {
      const proposal = deps.review.get(id);
      if (proposal?.kind === 'skill' && deps.refreshTools !== undefined) await deps.refreshTools(proposal.threadId).catch(() => undefined);
      const result = deps.review.keep(id, text === undefined ? {} : { text });
      if (result.ok) {
        deps.log?.({ event: 'learn-kept', kind: result.kind });
        return { kept: true, problem: null };
      }
      return { kept: false, problem: PROBLEMS.has(result.reason) ? (result.reason as LearnKeepResponse['problem']) : 'gone' };
    },
    discard(id) {
      const discarded = deps.review.discard(id);
      if (discarded) deps.log?.({ event: 'learn-discarded' });
      return { discarded };
    },
  };
}
