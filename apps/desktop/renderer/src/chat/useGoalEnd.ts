import { useState } from 'react';
import type { JobView } from '../bridge';
import { isJobActive } from '../jobs/api';
import type { ChatMessage } from './chatState';

/** Where a finished goal's card stands: after the last message there was when it ended. */
export interface GoalEnd {
  jobId: string;
  after: string | null;
}

/** By the clock: main's times say which messages are older than the goal's end. */
function endByTime(job: JobView, messages: readonly ChatMessage[]): GoalEnd | null {
  if (!messages.some((m) => m.at !== undefined)) return { jobId: job.id, after: messages.at(-1)?.id ?? null };
  const last = messages.findLast((m) => m.at !== undefined && m.at <= job.updatedAt);
  // All of them came later: the goal ended in an older page, which is not here.
  return last ? { jobId: job.id, after: last.id } : null;
}

/**
 * The place of the chat's finished goal in its log; null while it works, or when it ended any other
 * way. A goal that ends while the chat is open ends after its last words, whose time only main knows.
 */
export function useGoalEnd(job: JobView | null, messages: readonly ChatMessage[], settled: boolean): GoalEnd | null {
  const [watched, setWatched] = useState<{ id: string; end?: GoalEnd } | null>(null);
  if (job && isJobActive(job) && watched?.id !== job.id) setWatched({ id: job.id });
  const over = job?.status === 'done' && settled ? job : null;
  if (over && watched?.id === over.id && !watched.end) {
    setWatched({ id: over.id, end: { jobId: over.id, after: messages.at(-1)?.id ?? null } });
  }
  if (!over && !(job && watched?.id === job.id && watched.end)) return null;
  if (!job || job.status !== 'done') return null;
  if (watched?.id !== job.id) return endByTime(job, messages);
  const end = watched.end ?? null;
  // Read again, the chat has main's own names for the messages that came in here.
  return end === null || end.after === null || messages.some((m) => m.id === end.after) ? end : endByTime(job, messages);
}
