import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JobTries, JobView, MajarraBridge } from '../bridge';
import { HELD } from '../godmode/HeldKey';
import { keepSecret } from '../godmode/api';
import type { MessageKey } from '../i18n';
import { connectAppsTools, type ConnectAppsTools } from './appSuggestions';
import { answerJob, cancelJob, getJob, getSiteWarnings, onJobUpdated, startJob, type SiteWarningView } from './api';

/** What the person last asked for that did not go through, in main's or the renderer's codes. */
export type JobProblem =
  | { action: 'start' | 'answer' | 'cancel'; code: string }
  /** job.answer said the job no longer waits; job.cancel said it had already ended. */
  | { action: 'answer' | 'cancel'; code: 'STALE' };

export interface JobState {
  /** The thread's newest job (finished or not); null before the first answer or when it never had one. */
  job: JobView | null;
  /** A start, answer or stop is on its way to main. */
  busy: boolean;
  problem: JobProblem | null;
  /** Start a job on the thread; resolves true when main took it. `persist`: started with Goal mode on. */
  start: (goal: string, budgetUsd?: number, persist?: boolean, more?: { tries?: JobTries; secretOk?: true }, onHeld?: () => void) => Promise<boolean>;
  /**
   * Answer the job's one question; budgetUsd answers a `cap` block (null: no budget) and approve a
   * `run_check` block; secretOk sends words that hold a key as they are. Resolves true when main took it.
   */
  answer: (text: string, budgetUsd?: number | null, approve?: boolean, secretOk?: true) => Promise<boolean>;
  cancel: () => Promise<void>;
  clearProblem: () => void;
  /** P12-D3: sites in a goal that often stop automated browsers; empty when unknown. Never throws. */
  siteWarnings?: (goal: string) => Promise<SiteWarningView[]>;
  /** P12-K4: find and connect the apps a `connect` block names, from the question itself. */
  connectApps?: ConnectAppsTools;
  /** Saves what a `secret` block asks for in the vault: true, or what to say when it is not saved. */
  saveSecret?: (name: string, value: string) => Promise<true | MessageKey>;
}

/** A newer view of the same job, or another job: never step back to an older view of one job. */
const fresher = (next: JobView, now: JobView | null) => !now || now.id !== next.id || next.updatedAt >= now.updatedAt;

/**
 * Goal mode for one thread (P11-F1): the thread's newest job from job.get, kept live by job.updated
 * pushes for that thread only, with start / answer / cancel. Never throws; failures land in `problem`.
 * `onStart`: a goal began here, and holds nothing that looks like a secret.
 */
export function useJob(bridge: MajarraBridge | null, threadId: string | null, onStart?: (goal: string) => void): JobState {
  const [slot, setSlot] = useState<{ threadId: string | null; job: JobView | null }>({ threadId, job: null });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<JobProblem | null>(null);
  const threadRef = useRef(threadId);
  const started = useRef(onStart);
  useEffect(() => {
    threadRef.current = threadId;
    started.current = onStart;
  });

  // A thread switch starts from nothing: the last thread's job never shows on this one.
  if (slot.threadId !== threadId) {
    setSlot({ threadId, job: null });
    setProblem(null);
  }
  const job = slot.threadId === threadId ? slot.job : null;

  const take = useCallback((next: JobView) => {
    setSlot((s) => (s.threadId === next.threadId && fresher(next, s.job) ? { threadId: s.threadId, job: next } : s));
  }, []);

  const reload = useCallback(
    (id: string) => {
      if (!bridge) return;
      void getJob(bridge, id).then((r) => {
        // A failed read keeps what is on screen; a thread with no job shows none.
        if (r.ok && r.value.job && threadRef.current === id) take(r.value.job);
      });
    },
    [bridge, take],
  );

  useEffect(() => {
    if (threadId) reload(threadId);
  }, [threadId, reload]);

  useEffect(() => {
    if (!bridge || !threadId) return;
    return onJobUpdated(bridge, (next) => {
      if (next.threadId === threadId) take(next);
    });
  }, [bridge, threadId, take]);

  const start = useCallback(
    async (goal: string, budgetUsd?: number, persist?: boolean, more: { tries?: JobTries; secretOk?: true } = {}, onHeld?: () => void) => {
      if (!bridge || !threadId) return false;
      const told = started.current;
      setBusy(true);
      setProblem(null);
      const r = await startJob(bridge, { threadId, goal, ...(budgetUsd !== undefined && { budgetUsd }), ...(persist === true && { persist }), ...more });
      setBusy(false);
      if (!r.ok) {
        setProblem({ action: 'start', code: r.code });
        if (r.code === HELD) onHeld?.();
        // Another window may have started one: show it.
        if (r.code === 'JOB_OPEN') reload(threadId);
        return false;
      }
      take(r.value);
      if (!more.secretOk) told?.(goal);
      return true;
    },
    [bridge, threadId, reload, take],
  );

  const answer = useCallback(
    async (text: string, budgetUsd?: number | null, approve?: boolean, secretOk?: true) => {
      if (!bridge || !job) return false;
      setBusy(true);
      setProblem(null);
      const r = await answerJob(bridge, {
        jobId: job.id,
        text,
        ...(budgetUsd !== undefined && { budgetUsd }),
        ...(approve !== undefined && { approve }),
        ...(secretOk && { secretOk }),
      });
      setBusy(false);
      reload(job.threadId);
      if (!r.ok) {
        setProblem({ action: 'answer', code: r.code });
        return false;
      }
      if (!r.value.answered) {
        setProblem({ action: 'answer', code: 'STALE' });
        return false;
      }
      return true;
    },
    [bridge, job, reload],
  );

  const cancel = useCallback(async () => {
    if (!bridge || !job) return;
    setBusy(true);
    setProblem(null);
    const r = await cancelJob(bridge, job.id);
    setBusy(false);
    reload(job.threadId);
    if (!r.ok) setProblem({ action: 'cancel', code: r.code });
    else if (!r.value.cancelled) setProblem({ action: 'cancel', code: 'STALE' });
  }, [bridge, job, reload]);

  const clearProblem = useCallback(() => setProblem(null), []);

  const siteWarnings = useCallback(
    async (goal: string): Promise<SiteWarningView[]> => {
      if (!bridge || goal.trim() === '') return [];
      const r = await getSiteWarnings(bridge, goal);
      return r.ok ? r.value : [];
    },
    [bridge],
  );

  const connectApps = useMemo(() => (bridge ? connectAppsTools(bridge) : undefined), [bridge]);

  const saveSecret = useMemo(() => (bridge ? (name: string, value: string) => keepSecret(bridge, name, value) : undefined), [bridge]);

  return { job, busy, problem, start, answer, cancel, clearProblem, siteWarnings, ...(connectApps && { connectApps }), ...(saveSecret && { saveSecret }) };
}
