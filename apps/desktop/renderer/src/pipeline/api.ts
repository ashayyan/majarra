/**
 * P12-H4: start a pipeline over the bridge. Checked and never throws, like the other settings
 * calls: the answer is each step's chat, in order.
 */
import type { MajarraBridge } from '../bridge';

export const PIPELINE_STEPS_MIN = 2;
export const PIPELINE_STEPS_MAX = 5;
export const PIPELINE_TITLE_MAX = 80;
export const PIPELINE_GOAL_MAX = 4_000;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

export type PipelineResult = { ok: true; threadIds: string[] } | { ok: false; code: string };

export interface PipelineDraft {
  title: string;
  goal: string;
  /** Bot ids in step order; '' for a step not picked yet. */
  steps: string[];
}

export type PipelineProblem = 'nameBlank' | 'goalBlank' | 'stepEmpty';

/** What stops a start, checked before any call. */
export function pipelineProblems(draft: PipelineDraft): PipelineProblem[] {
  const problems: PipelineProblem[] = [];
  const title = draft.title.trim();
  if (title === '' || CONTROL.test(title)) problems.push('nameBlank');
  if (draft.goal.trim() === '') problems.push('goalBlank');
  if (draft.steps.length < PIPELINE_STEPS_MIN || draft.steps.some((id) => id === '')) problems.push('stepEmpty');
  return problems;
}

export async function startPipeline(bridge: MajarraBridge, draft: PipelineDraft, secretOk = false): Promise<PipelineResult> {
  if (!bridge.channels.includes('pipeline.start')) return { ok: false, code: 'NOT_IMPLEMENTED' };
  if (pipelineProblems(draft).length > 0) return { ok: false, code: 'INVALID_PAYLOAD' };
  let reply: unknown;
  try {
    reply = await bridge.invoke('pipeline.start', { title: draft.title.trim(), goal: draft.goal.trim(), botIds: [...draft.steps], ...(secretOk && { secretOk: true as const }) });
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(reply) || typeof reply.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!reply.ok) {
    return { ok: false, code: isRecord(reply.error) && typeof reply.error.code === 'string' ? reply.error.code : 'BAD_RESPONSE' };
  }
  const data = reply.data;
  if (!isRecord(data) || !Array.isArray(data.threadIds)) return { ok: false, code: 'BAD_RESPONSE' };
  const ids = data.threadIds.filter((id): id is string => typeof id === 'string' && UUID.test(id));
  if (ids.length !== data.threadIds.length || ids.length < PIPELINE_STEPS_MIN) return { ok: false, code: 'BAD_RESPONSE' };
  return { ok: true, threadIds: ids };
}
