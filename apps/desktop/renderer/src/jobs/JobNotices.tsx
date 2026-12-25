import { useEffect, useRef, useState } from 'react';
import type { JobBlockKind, JobView, MajarraBridge } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { useNoticesShown } from '../shell/NoticeTray';
import { SuhailNote } from '../states/SuhailNote';
import { BotTitle } from '../bots/BotTitle';
import { fillTemplate } from '../galaxy/model';
import { onJobUpdated } from './api';
import { isSkipped } from './steps';

/** At most this many job notices at once; the oldest goes first. */
export const MAX_JOB_NOTICES = 3;
/** Longest goal a notice shows; the job view has the whole goal. */
export const NOTICE_GOAL_MAX = 60;

const REASON: Readonly<Record<JobBlockKind, MessageKey>> = {
  login: 'jobNoticeLogin',
  payment: 'jobNoticePayment',
  captcha: 'jobNoticeCaptcha',
  decision: 'jobNoticeDecision',
  cap: 'jobNoticeCap',
  stuck: 'jobNoticeStuck',
  run_check: 'jobNoticeRunCheck',
  connect: 'jobNoticeConnect',
  purchase: 'jobNoticePurchase',
  clarify: 'jobNoticeClarify',
  secret: 'godNoticeSecret',
  parked: 'godNoticeParked',
  god_over: 'godNoticeOver',
};

/**
 * The moment a job is worth a notice for, as a key: a new block (its kind and question), done or
 * failed. Null while it plans or works, and after the person stopped it themselves.
 */
export function jobNoticeKey(job: JobView): string | null {
  switch (job.status) {
    case 'blocked':
      return job.block ? `blocked:${job.block.kind}:${job.block.position ?? ''}:${job.block.question}` : null;
    case 'done':
    case 'failed':
      return job.status;
    default:
      return null;
  }
}

/** The notice's sentence ("{name}" is the goal), why it waits, and whether something went wrong. */
export function jobNoticeText(job: JobView): { key: MessageKey; reason: MessageKey | null; tone: 'notice' | 'error' } | null {
  switch (job.status) {
    case 'blocked':
      return job.block ? { key: 'jobNoticeBlocked', reason: REASON[job.block.kind], tone: 'notice' } : null;
    case 'done':
      return { key: job.items.some(isSkipped) ? 'jobNoticeDoneSkipped' : 'jobNoticeDone', reason: null, tone: 'notice' };
    case 'failed':
      return { key: 'jobNoticeFailed', reason: null, tone: 'error' };
    default:
      return null;
  }
}

/** The goal on one line, cut to NOTICE_GOAL_MAX characters. */
export function noticeGoal(goal: string): string {
  const line = goal.replace(/\s+/g, ' ').trim();
  const chars = [...line];
  return chars.length <= NOTICE_GOAL_MAX ? line : `${chars.slice(0, NOTICE_GOAL_MAX - 1).join('').trimEnd()}…`;
}

interface JobNoticesProps {
  bridge: MajarraBridge;
  /** The thread on screen: its job view already says what changed, so it gets no notice. */
  openThreadId: string | null;
  /** Show the thread the job works on. */
  onOpen: (job: JobView) => void;
}

/**
 * P11-B2: a goal-mode job on another thread waits on you, finished or failed, said in the
 * notices' tray, those that wait on you first. One notice per job, told once per moment (the same
 * block pushed again shows nothing new), at most three, each with Open and Dismiss. A notice goes
 * away by itself once its job moves on or its thread is opened.
 */
export function JobNotices({ bridge, openThreadId, onOpen }: JobNoticesProps) {
  const t = useT();
  const [notices, setNotices] = useState<readonly JobView[]>([]);
  const seen = useRef(new Map<string, string | null>());
  const openRef = useRef(openThreadId);
  useEffect(() => {
    openRef.current = openThreadId;
  });

  useEffect(
    () =>
      onJobUpdated(bridge, (job) => {
        const key = jobNoticeKey(job);
        const before = seen.current.get(job.id);
        seen.current.set(job.id, key);
        const tell = key !== null && key !== before && job.threadId !== openRef.current;
        setNotices((list) => {
          const others = list.filter((n) => n.id !== job.id);
          if (tell) return [...others, job].slice(-MAX_JOB_NOTICES);
          // Moved on (answered in another window, working again, stopped): the notice is stale.
          if (key === null) return others.length === list.length ? list : others;
          return list.map((n) => (n.id === job.id ? job : n));
        });
      }),
    [bridge],
  );

  // Opening the job's thread shows the job view, which says the same: the notice has done its job.
  const [shownThread, setShownThread] = useState(openThreadId);
  if (shownThread !== openThreadId) {
    setShownThread(openThreadId);
    if (openThreadId && notices.some((n) => n.threadId === openThreadId)) setNotices(notices.filter((n) => n.threadId !== openThreadId));
  }

  const dismiss = (jobId: string) => setNotices((list) => list.filter((n) => n.id !== jobId));

  const shown = useNoticesShown('jobs', notices.length);
  if (shown === 0) return null;
  const waits = (job: JobView) => Number(job.status === 'blocked');
  return (
    <section className="routine-notices job-notices" aria-label={t('jobNoticesLabel')}>
      {notices.toReversed().sort((a, b) => waits(b) - waits(a)).slice(0, shown).map((job) => {
        const text = jobNoticeText(job);
        if (!text) return null;
        const name = noticeGoal(job.goal);
        return (
          <div key={job.id} className="routine-notice job-notice" data-status={job.status}>
            <SuhailNote
              tone={text.tone}
              action={
                <span className="routine-notice-actions">
                  <button
                    type="button"
                    className="btn btn-small"
                    aria-label={fillTemplate(t('jobNoticeOpenLabel'), { name })}
                    onClick={() => {
                      dismiss(job.id);
                      onOpen(job);
                    }}
                  >
                    {t('jobNoticeOpen')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-small"
                    aria-label={fillTemplate(t('jobNoticeDismissLabel'), { name })}
                    onClick={() => dismiss(job.id)}
                  >
                    {t('jobNoticeDismiss')}
                  </button>
                </span>
              }
            >
              <p className="suhail-note-text">
                <BotTitle template={t(text.key)} name={name} />
              </p>
              {text.reason && <p className="suhail-note-aside">{t(text.reason)}</p>}
            </SuhailNote>
          </div>
        );
      })}
    </section>
  );
}
