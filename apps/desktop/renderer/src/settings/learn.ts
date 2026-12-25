/**
 * P8-F1: the learning review over the bridge. Checked and never throws, like updates.ts. Keeping
 * or discarding is only ever the person's press; the renderer sends an id and, at most, their own
 * words for the fact.
 */
import type { MessageKey } from '../i18n';
import {
  LEARN_KEEP_PROBLEMS,
  LEARN_TEXT_MAX,
  type LearnKeepProblemView,
  type LearnProposalView,
  type LearnStateView,
  type MajarraBridge,
} from '../bridge';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const PROPOSAL_KEYS = 'action,before,botName,createdAt,id,kind,outside,scope,skillName,skillSteps,text,threadId,updatesSkill';

export type LearnResult = { ok: true; state: LearnStateView } | { ok: false; code: string };
export type LearnKeepResult = { ok: true; kept: true } | { ok: true; kept: false; problem: LearnKeepProblemView } | { ok: false; code: string };

/** One proposal: exactly its fields, a memory with a scope and no steps, a skill with a name and steps. */
export function readLearnProposal(raw: unknown): LearnProposalView | null {
  if (!isRecord(raw) || Object.keys(raw).sort().join(',') !== PROPOSAL_KEYS) return null;
  if (!isText(raw.id, 100) || raw.id === '' || !isText(raw.threadId, 100) || !isText(raw.createdAt, 40)) return null;
  if (!isText(raw.text, LEARN_TEXT_MAX) || raw.text.trim() === '') return null;
  if (raw.botName !== null && !isText(raw.botName, 200)) return null;
  if (typeof raw.updatesSkill !== 'boolean') return null;
  // P8-B1: what a memory suggestion does, the fact it changes, and whether it came from outside content.
  if (raw.action !== 'add' && raw.action !== 'replace' && raw.action !== 'archive') return null;
  if (raw.before !== null && !isText(raw.before, LEARN_TEXT_MAX)) return null;
  if (typeof raw.outside !== 'boolean') return null;
  if (raw.kind === 'skill' && raw.action !== 'add') return null;
  if (raw.kind === 'memory') {
    if ((raw.scope !== 'user' && raw.scope !== 'bot') || raw.skillName !== null || raw.skillSteps !== null || raw.updatesSkill) return null;
  } else if (raw.kind === 'skill') {
    if (raw.scope !== null || !isText(raw.skillName, 64) || raw.skillName === '' || !isText(raw.skillSteps, 20_000)) return null;
  } else {
    return null;
  }
  return {
    id: raw.id,
    kind: raw.kind,
    scope: raw.scope,
    botName: raw.botName,
    text: raw.text,
    skillName: raw.skillName,
    skillSteps: raw.skillSteps,
    updatesSkill: raw.updatesSkill,
    threadId: raw.threadId,
    createdAt: raw.createdAt,
    action: raw.action,
    before: raw.before,
    outside: raw.outside,
  };
}

/** The whole state, or null when any part of it is off. */
export function readLearnState(raw: unknown): LearnStateView | null {
  if (!isRecord(raw) || Object.keys(raw).sort().join(',') !== 'proposals,review') return null;
  if (typeof raw.review !== 'boolean' || !Array.isArray(raw.proposals) || raw.proposals.length > 100) return null;
  const proposals: LearnProposalView[] = [];
  for (const item of raw.proposals) {
    const p = readLearnProposal(item);
    if (p === null) return null;
    proposals.push(p);
  }
  return { review: raw.review, proposals };
}

async function call(run: () => Promise<unknown>): Promise<{ ok: true; data: unknown } | { ok: false; code: string }> {
  let reply: unknown;
  try {
    reply = await run();
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(reply) || typeof reply.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!reply.ok) {
    const code = isRecord(reply.error) && typeof reply.error.code === 'string' ? reply.error.code : 'BAD_RESPONSE';
    return { ok: false, code };
  }
  return { ok: true, data: reply.data };
}

async function state(run: () => Promise<unknown>): Promise<LearnResult> {
  const reply = await call(run);
  if (!reply.ok) return reply;
  const read = readLearnState(reply.data);
  return read ? { ok: true, state: read } : { ok: false, code: 'BAD_RESPONSE' };
}

export function getLearnState(bridge: MajarraBridge): Promise<LearnResult> {
  if (!bridge.channels.includes('learn.list')) return Promise.resolve({ ok: false, code: 'NOT_IMPLEMENTED' });
  return state(() => bridge.invoke('learn.list', {}));
}

export function setLearnReview(bridge: MajarraBridge, review: boolean): Promise<LearnResult> {
  return state(() => bridge.invoke('learn.setReview', { review }));
}

/** Keep a proposal; `text` is the person's own wording, sent only when they changed it. */
export async function keepProposal(bridge: MajarraBridge, id: string, text?: string, secretOk?: true): Promise<LearnKeepResult> {
  const reply = await call(() => bridge.invoke('learn.keep', { id, ...(text !== undefined && { text }), ...(secretOk && { secretOk }) }));
  if (!reply.ok) return reply;
  const d = reply.data;
  if (!isRecord(d) || typeof d.kept !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (d.kept) return d.problem === null ? { ok: true, kept: true } : { ok: false, code: 'BAD_RESPONSE' };
  if (typeof d.problem !== 'string' || !(LEARN_KEEP_PROBLEMS as readonly string[]).includes(d.problem)) return { ok: false, code: 'BAD_RESPONSE' };
  return { ok: true, kept: false, problem: d.problem as LearnKeepProblemView };
}

/** True when main dropped it (or it was already gone, which the caller treats the same). */
export async function discardProposal(bridge: MajarraBridge, id: string): Promise<boolean> {
  const reply = await call(() => bridge.invoke('learn.discard', { id }));
  return reply.ok && isRecord(reply.data) && typeof reply.data.discarded === 'boolean';
}

/** Why a keep was refused, in the person's words. */
export const LEARN_PROBLEM_WORDS: Readonly<Record<LearnKeepProblemView, MessageKey>> = {
  gone: 'learnGone',
  text: 'learnTextProblem',
  secret: 'learnSkillSecret',
  too_many: 'learnSkillTooMany',
  name: 'learnSkillProblem',
  description: 'learnSkillProblem',
  steps: 'learnSkillProblem',
  too_long: 'learnSkillProblem',
  bot: 'learnSkillProblem',
  replay: 'learnSkillReplayFailed',
};
