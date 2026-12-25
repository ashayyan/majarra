import { useEffect, useMemo, useRef, useState } from 'react';
import type { JobBlockKind, JobView, MajarraBridge, ParkedKind, ThreadSummary } from '../bridge';
import { CHAT_READY } from '../chat/ready';
import { usePlanDrafts } from '../chat/usePlanDrafts';
import type { BotView, Wait } from '../galaxy/model';
import { GOD_READY } from '../godmode/ready';
import { useParked } from '../godmode/useParked';
import type { MessageKey } from '../i18n';
import { getJob, onJobUpdated } from '../jobs/api';
import type { LiveRun } from './liveRuns';

/** One chat that cannot go on without the person, and what it asks (bot text: shown as is). */
export interface NeedsYou {
  threadId: string;
  botId: string | null;
  line: string;
  /** Where it is answered: a card in the chat, or the chat's plan. */
  kind: 'approval' | 'plan';
  /** What the person has to do. */
  wait: Wait;
  /** When it began to wait, as Date.now(). */
  since: number;
}

/** What a stopped goal or a parked step waits for. */
export function waitOf(kind: ParkedKind | JobBlockKind | null | undefined): Wait {
  if (kind === 'login' || kind === 'connect') return 'signIn';
  if (kind === 'payment' || kind === 'purchase' || kind === 'step') return 'approval';
  return 'question';
}

/** A row under Needs you, in words: the chat, the bot when it is one's own, and what is wanted. The same everywhere. */
export function needWords(need: NeedsYou, bots: readonly BotView[], threads: readonly ThreadSummary[], t: (key: MessageKey) => string) {
  return {
    bot: bots.find((b) => b.id === need.botId),
    chat: threads.find((x) => x.id === need.threadId)?.title ?? t('chatNew'),
    line: need.line || t('botStateWaiting'),
  };
}

/** Chats asked for an open plan when the app opens, most recent first. */
const ASK_FIRST = 20;

/** The newest plan of each chat that has one in progress. */
function useOpenJobs(bridge: MajarraBridge | null, threads: readonly ThreadSummary[]): ReadonlyMap<string, JobView> {
  const [jobs, setJobs] = useState<ReadonlyMap<string, JobView>>(new Map());
  useEffect(() => {
    if (!bridge) return undefined;
    return onJobUpdated(bridge, (job) => setJobs((was) => withJob(was, job)));
  }, [bridge]);
  // Asked once: from then on job.updated tells.
  const asked = useRef(false);
  useEffect(() => {
    if (!bridge || asked.current || threads.length === 0) return;
    asked.current = true;
    for (const thread of threads.slice(0, ASK_FIRST)) {
      void getJob(bridge, thread.id).then((r) => {
        const job = r.ok ? r.value.job : null;
        if (job) setJobs((was) => (was.has(job.threadId) ? was : withJob(was, job)));
      });
    }
  }, [bridge, threads]);
  return jobs;
}

function withJob(was: ReadonlyMap<string, JobView>, job: JobView): ReadonlyMap<string, JobView> {
  const open = job.status === 'planning' || job.status === 'running' || job.status === 'blocked';
  if (!open && !was.has(job.threadId)) return was;
  const next = new Map(was);
  if (open) next.set(job.threadId, job);
  else next.delete(job.threadId);
  return next;
}

/** What waits for the person anywhere in the app, whether a plan is being worked on, and how many helpers each bot has at work. */
export function useNeedsYou(bridge: MajarraBridge | null, threads: readonly ThreadSummary[], runs: readonly LiveRun[]) {
  const jobs = useOpenJobs(bridge, threads);
  const parked = useParked(GOD_READY ? bridge : null, threads);
  const drafts = usePlanDrafts(CHAT_READY ? bridge : null, threads);
  return useMemo(() => {
    const botOf = new Map(threads.map((t) => [t.id, t.botId ?? null]));
    const list = new Map<string, NeedsYou>();
    const helpers = new Map<string, number>();
    for (const job of jobs.values()) {
      const botId = botOf.get(job.threadId);
      const atWork = job.helpers.filter((h) => h.status === 'running').length;
      if (botId && atWork > 0) helpers.set(botId, (helpers.get(botId) ?? 0) + atWork);
      if (job.status === 'blocked') list.set(job.threadId, { threadId: job.threadId, botId: botOf.get(job.threadId) ?? null, line: job.block?.question ?? job.goal, kind: 'plan', wait: waitOf(job.block?.kind), since: Date.parse(job.updatedAt) });
    }
    // One row for a chat: what stops its goal comes before a parked step or a plan to read.
    for (const need of [...parked, ...drafts]) if (!list.has(need.threadId)) list.set(need.threadId, need);
    for (const run of runs) if (run.doing === 'waiting') list.set(run.threadId, { threadId: run.threadId, botId: run.botId ?? botOf.get(run.threadId) ?? null, line: run.line ?? '', kind: 'approval', wait: 'approval', since: run.asked ?? run.since });
    return { needs: [...list.values()], planRunning: [...jobs.values()].some((j) => j.status !== 'blocked'), helpers };
  }, [jobs, parked, drafts, runs, threads]);
}
