import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useT, type MessageKey } from '../i18n';
import { fillTemplate } from '../galaxy/model';
import { formatCost, formatLatency } from '../chat/replyMeta';
import { markEstimate, planUnitsText } from '../usage/format';
import type { ActivityView, StepStatus, StepView } from '../chat/activity';
import type { EngineErrorCode } from '../chat/chatState';
import { LineIcon } from '../icons/LineIcon';
import { PlanetDot } from '../planets/PlanetDot';
import { StepNode } from './StepNode';
import type { Speaker } from '../rooms/RoomSky';

/**
 * Run panel / Activity view (UX-4, docs/UX.md §2): every step of the open thread's current or
 * last run on one line, the active one marked by a turning ring, plus the run's time, usage
 * and a stop button.
 *
 * It reads what ChatView already derived from run.event (no second subscription): ChatView
 * publishes { threadId, view } into a small store, and the view object only changes when a step
 * does, so streamed text never renders this panel (P1.5-F1 budget).
 */

// ---------- Store ----------

export interface RunPanelSnapshot {
  threadId: string | null;
  view: ActivityView | null;
  /** The thread already holds messages: its earlier runs are not kept here yet. */
  hasHistory: boolean;
  /** P2-F2: a room thread's bots, to name whose turn it is (view.turn). */
  speakers?: readonly Speaker[];
}

export interface RunPanelStore {
  get(): RunPanelSnapshot;
  set(next: RunPanelSnapshot): void;
  subscribe(onChange: () => void): () => void;
}

const NOTHING: RunPanelSnapshot = Object.freeze({ threadId: null, view: null, hasHistory: false });

export function createRunPanelStore(): RunPanelStore {
  let current = NOTHING;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    set(next) {
      if (
        next.threadId === current.threadId &&
        next.view === current.view &&
        next.hasHistory === current.hasHistory &&
        next.speakers === current.speakers
      )
        return;
      current = next;
      for (const l of [...listeners]) l();
    },
    subscribe(onChange) {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
  };
}

// ---------- Words ----------

const STATUS_COPY: Record<StepStatus, MessageKey> = {
  active: 'stepActive',
  running: 'toolRunning',
  done: 'toolDone',
  waiting: 'toolWaiting',
  approved: 'stepApproved',
  denied: 'toolDenied',
  expired: 'stepExpired',
  stopped: 'toolStopped',
  completed: 'runFinished',
  cancelled: 'runStopped',
  error: 'runFailed',
};

const WHY_COPY: Record<EngineErrorCode, MessageKey> = {
  AUTH_REQUIRED: 'runWhyAuth',
  RATE_LIMITED: 'runWhyRateLimited',
  NETWORK: 'runWhyNetwork',
  ENGINE_CRASHED: 'runWhyCrashed',
  INVALID_OUTPUT: 'runWhyInvalidOutput',
  UNKNOWN: 'runWhyUnknown',
};

type T = (key: MessageKey) => string;

/** The step's name in plain words: the tool's own name for a tool call. */
function stepTitle(step: StepView, t: T): string {
  switch (step.kind) {
    case 'thinking':
      return t('stepThinking');
    case 'reply':
      return t('stepReply');
    case 'approval':
      return t('stepApproval');
    case 'tool':
      return step.tool?.name ?? '';
    case 'end':
      return t(STATUS_COPY[step.status]);
  }
}

/** What the live region says: the active step and its status, or how the run ended. */
function announcement(view: ActivityView | null, t: T): string {
  if (!view) return '';
  const step = view.live ? view.steps[view.activeIndex] : view.steps.at(-1);
  if (!step) return '';
  if (step.kind === 'end') return step.error ? `${t(STATUS_COPY[step.status])}. ${t(WHY_COPY[step.error])}` : t(STATUS_COPY[step.status]);
  return fillTemplate(t('runPanelAnnounce'), { step: stepTitle(step, t), status: t(STATUS_COPY[step.status]) });
}

// ---------- Numbers ----------

const COUNT = new Intl.NumberFormat('en-US');

/** Run time as m:ss (h:mm:ss past an hour). */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/**
 * The run clock. While the run is live it ticks once a second by writing its own text, not by
 * rendering: the panel's render count stays tied to steps.
 */
export function Elapsed({ view }: { view: Pick<ActivityView, 'live' | 'startedAt' | 'elapsedMs'> }) {
  const ref = useRef<HTMLSpanElement>(null);
  const { live, startedAt, elapsedMs } = view;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !live || startedAt === null) return;
    const tick = () => {
      el.textContent = formatClock(performance.now() - startedAt);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [live, startedAt]);
  return (
    <span ref={ref} className="figure run-meter-value" data-testid="run-elapsed">
      {live ? null : formatClock(elapsedMs ?? 0)}
    </span>
  );
}

function Usage({ view, t }: { view: ActivityView; t: T }) {
  const usage = view.usage;
  const known = view.startedAt !== null;
  return (
    <div role="group" aria-label={t('runPanelUsage')} className="run-usage">
      <div className="run-meters">
        {known && (
          <div className="run-meter">
            <span className="run-meter-label">{t('runPanelTime')}</span>
            <Elapsed view={view} />
          </div>
        )}
        <div className="run-meter">
          <span className="run-meter-label">{t('runPanelTokens')}</span>
          {usage ? (
            <span className="figure run-meter-value">
              {COUNT.format(usage.inputTokens + usage.outputTokens)}
            </span>
          ) : (
            <span className="run-meter-none">{t('runPanelNotYet')}</span>
          )}
        </div>
      </div>
      {usage && (
        <dl className="run-usage-list">
          <div>
            <dt>{t('runPanelIn')}</dt>
            <dd className="num-small">{COUNT.format(usage.inputTokens)}</dd>
          </div>
          <div>
            <dt>{t('runPanelOut')}</dt>
            <dd className="num-small">{COUNT.format(usage.outputTokens)}</dd>
          </div>
          <div>
            <dt>{t('runPanelCache')}</dt>
            <dd className="num-small">{COUNT.format(usage.cacheTokens)}</dd>
          </div>
          <div>
            <dt>{t('runPanelCost')}</dt>
            {usage.costUsd === null ? (
              <dd className="run-usage-none">{t('runPanelNotReported')}</dd>
            ) : (
              <dd className="num-small" data-cost-estimated={usage.costEstimated ? 'true' : undefined}>
                <bdi>{markEstimate(formatCost(usage.costUsd), usage.costEstimated)}</bdi>
                {usage.costEstimated && <span className="run-usage-note"> {t('costEstimatedWord')}</span>}
              </dd>
            )}
          </div>
          {usage.planUnits.length > 0 && (
            <div>
              <dt>{t('runPanelPlanUse')}</dt>
              <dd className="num-small">
                <bdi>{planUnitsText(usage.planUnits)}</bdi>
              </dd>
            </div>
          )}
        </dl>
      )}
    </div>
  );
}

// ---------- Timeline ----------

function Step({ step, active, t }: { step: StepView; active: boolean; t: T }) {
  return (
    <li
      className="run-step"
      data-kind={step.kind}
      data-status={step.status}
      aria-current={active ? 'step' : undefined}
    >
      <span className="run-step-node">
        <StepNode step={step} active={active} />
      </span>
      <div className="run-step-body">
        {step.kind === 'tool' ? (
          <p className="run-step-title">
            <bdi className="run-step-tool" dir="ltr" translate="no">
              {step.tool?.name}
            </bdi>
          </p>
        ) : (
          <p className="run-step-title">{stepTitle(step, t)}</p>
        )}
        {(step.tool?.target ?? step.summary) && (
          <bdi className="run-step-target" dir="ltr" translate="no">
            {step.tool?.target ?? step.summary}
          </bdi>
        )}
        {step.kind === 'end' ? (
          step.error && <p className="run-step-why">{t(WHY_COPY[step.error])}</p>
        ) : (
          <p className="run-step-meta">
            <span className="run-step-status" data-status={step.status}>
              <span className="run-step-mark" aria-hidden="true" />
              {t(STATUS_COPY[step.status])}
            </span>
            {step.ms !== null && <span className="run-step-time num-small">{formatLatency(step.ms)}</span>}
          </p>
        )}
      </div>
    </li>
  );
}

/** Running, or how the run ended, in a word and a coloured mark. */
function RunStateBadge({ view }: { view: ActivityView }) {
  const t = useT();
  const end = view.live ? null : view.steps.at(-1);
  return (
    <p className="run-state" data-state={end ? end.status : 'live'} data-testid="run-state">
      {end ? (
        <span className="run-state-mark" aria-hidden="true" />
      ) : (
        // STYLE.md §5: a live run shows a moving trail, never a spinner.
        <span className="run-state-trail" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
      )}
      {end ? t(STATUS_COPY[end.status]) : t('runStateLive')}
    </p>
  );
}

/** P4-F1: the run panel shows one run; the logbook keeps every step of every run. */
function LogbookLink({ onOpen }: { onOpen: () => void }) {
  const t = useT();
  return (
    <button type="button" className="run-logbook" onClick={onOpen}>
      <LineIcon name="time" />
      {t('runPanelLogbook')}
    </button>
  );
}

/** P2-F2: a room message's members in turn: who answers now, who waits. */
function Turns({ turn, speakers }: { turn: NonNullable<ActivityView['turn']>; speakers: readonly Speaker[] }) {
  const t = useT();
  const find = (id: string) => speakers.find((s) => s.id === id);
  const row = (id: string, now: boolean) => {
    const s = find(id);
    return (
      <li key={id} className="run-turn" data-now={now || undefined}>
        <PlanetDot color={s?.avatar} />
        <span className="run-turn-name" dir="auto">
          {s?.name ?? t('roomSpeakerGone')}
        </span>
      </li>
    );
  };
  return (
    <section className="run-turns" aria-label={t('roomTurnsTitle')}>
      <h3 className="run-turns-label">{t('roomTurnAnswering')}</h3>
      <ul className="run-turn-list">{row(turn.botId, true)}</ul>
      {turn.queued.length > 0 && (
        <>
          <h3 className="run-turns-label">{t('roomTurnQueued')}</h3>
          <ol className="run-turn-list">{turn.queued.map((id) => row(id, false))}</ol>
        </>
      )}
    </section>
  );
}

// ---------- The section ----------

interface RunPanelProps {
  store: RunPanelStore;
  /** "Stop this run": cancel the run of this thread (run.cancel). */
  onStop: (threadId: string | null) => void;
  /** P4-F1: open the logbook. Without it (no app bridge) there is no logbook link. */
  onOpenLogbook?: () => void;
}

/** What the open chat's run did and is doing, for the work panel's Plan tab. */
export function RunPanel({ store, onStop, onOpenLogbook }: RunPanelProps) {
  const t = useT();
  const snap = useSyncExternalStore(store.subscribe, store.get, store.get);
  // The run a stop was asked for: its button says so until the run ends.
  const [stopFor, setStopFor] = useState<string | null>(null);
  const { view, threadId, hasHistory } = snap;
  if (!view) {
    return (
      <section className="run-panel" aria-label={t('runPanelLabel')}>
        <p className="run-empty">{t(hasHistory ? 'runPanelEmptyHistory' : 'runPanelEmpty')}</p>
        {onOpenLogbook && <LogbookLink onOpen={onOpenLogbook} />}
      </section>
    );
  }
  const stopping = view.live && stopFor === view.key;

  return (
    <section className="run-panel" aria-label={t('runPanelLabel')}>
      <div className="run-head">
        <h3 className="run-title">{t('runPanelTitle')}</h3>
        <RunStateBadge view={view} />
      </div>
      <Usage view={view} t={t} />
      {view.turn && view.live && <Turns turn={view.turn} speakers={snap.speakers ?? []} />}
      {view.live && threadId !== null && (
        <button
          type="button"
          className="btn btn-stop run-stop"
          aria-disabled={stopping}
          onClick={() => {
            if (stopping) return;
            setStopFor(view.key);
            onStop(threadId);
          }}
        >
          <span className="stop-glyph" aria-hidden="true" />
          {stopping ? t('runPanelStopping') : t('runPanelStop')}
        </button>
      )}
      <ol className="run-steps" aria-label={t('runPanelSteps')}>
        {view.steps.map((step, i) => (
          <Step key={step.id} step={step} active={i === view.activeIndex} t={t} />
        ))}
      </ol>
      {onOpenLogbook && <LogbookLink onOpen={onOpenLogbook} />}
      <p role="status" aria-live="polite" className="sr-only">
        {announcement(view, t)}
      </p>
    </section>
  );
}
