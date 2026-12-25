import { useEffect, useMemo, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { fetchUsageRuns, type UsageRun } from '../usage/api';
import type { ChatMessage, ReplyMeta } from './chatState';
import { tokensPerSecond } from './speed';

/** What main measured of a run, as its reply says it. `from`: when its first words were stored. */
function numbersOf(run: UsageRun, from: string): ReplyMeta {
  const meta: ReplyMeta = { tokens: run.inputTokens + run.outputTokens };
  if (run.costUsd !== null) {
    meta.costUsd = run.costUsd;
    if (run.costStatus === 'estimated') meta.costEstimated = true;
  }
  // Only a completed reply is timed, as in the chat it was written in.
  if (run.status !== 'done' || run.endedAt === null) return meta;
  const end = Date.parse(run.endedAt);
  meta.ms = Math.max(0, end - Date.parse(run.startedAt));
  const rate = tokensPerSecond(run.outputTokens, end - Date.parse(from));
  if (rate !== null) meta.tokensPerSecond = rate;
  return meta;
}

/**
 * What a reply took. One that streamed in here measured itself; for one read from main, main's own
 * record of the run it was written in says it.
 */
export function useReplyNumbers(bridge: MajarraBridge | null, threadId: string | null, messages: readonly ChatMessage[]): (m: ChatMessage) => ReplyMeta | undefined {
  const [known, setKnown] = useState<{ threadId: string; runs: readonly UsageRun[] } | null>(null);
  // Another object each time the chat is read.
  const newest = messages.findLast((m) => m.role === 'assistant' && m.at !== undefined);
  useEffect(() => {
    if (!bridge || threadId === null || !newest) return undefined;
    let live = true;
    void fetchUsageRuns(bridge, threadId).then((runs) => {
      if (live && runs) setKnown({ threadId, runs });
    });
    return () => {
      live = false;
    };
  }, [bridge, threadId, newest]);

  return useMemo(() => {
    const runs = known?.threadId === threadId ? known.runs : [];
    return (m) => {
      const { at } = m;
      if (m.meta || m.role !== 'assistant' || at === undefined) return m.meta;
      const run = runs.find((r) => r.startedAt <= at && r.endedAt !== null && at <= r.endedAt);
      return run && numbersOf(run, at);
    };
  }, [known, threadId]);
}
