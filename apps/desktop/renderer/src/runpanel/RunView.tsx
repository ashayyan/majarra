import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useT, type MessageKey } from '../i18n';
import { fillTemplate } from '../galaxy/model';
import { formatCost, formatLatency } from '../chat/replyMeta';
import { markEstimate, planUnitsText } from '../usage/format';
import type { ActivityView, StepStatus, StepView } from '../chat/activity';
import type { EngineErrorCode } from '../chat/chatState';
import { stepsShown } from '../chat/stepsShown';
import { toolUnrun, toolWants, toolWords } from '../chat/toolWords';
import { LineIcon } from '../icons/LineIcon';
import { PlanetDot } from '../planets/PlanetDot';
import type { Speaker } from '../rooms/RoomSky';
import { useLocalStore } from '../shell/localStore';
import { StepNode } from './StepNode';
import type { RunPanelSnapshot } from './RunPanel';

// ---------- Words ----------

const STATUS_COPY: Record<StepStatus, MessageKey> = {
  active: 'stepActive',
  running: 'toolRunning',
  done: 'toolDone',
  notStarted: 'toolNotStarted',
  waiting: 'toolWaiting',
  approved: 'stepApproved',
  denied: 'toolDenied',
  never: 'toolNever',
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
  TEAM_LIMIT: 'runWhyTeamLimit',
  TEAM_REFUSED: 'runWhyTeamRefused',
  UNKNOWN: 'runWhyUnknown',
};

type T = (key: MessageKey) => string;

/** A step that has not run to its end is never said to have, nor one that waits or was refused to run. */
function toolTitle(name: string, status: StepStatus): string {
  if (status === 'waiting') return toolWants(name);
  if (status === 'denied' || status === 'never' || status === 'expired' || status === 'notStarted') return toolUnrun(name);
  return toolWords(name, status === 'active' || status === 'running' || status === 'stopped' ? 'doing' : 'did');
}

/** The step in plain words: what a tool call did, or does while it runs. */
export function stepTitle(step: StepView, t: T): string {
  switch (step.kind) {
    case 'thinking':
      return t('stepThinking');
    case 'reply':
      return t('stepReply');
    case 'approval':
      return t('stepApproval');
    case 'tool':
      return step.tool ? toolTitle(step.tool.name, step.status) : '';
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
    <span ref={ref} className="run-elapsed" data-testid="run-elapsed">
      {live ? null : formatClock(elapsedMs ?? 0)}
    </span>
  );
}

/**
 * What the run used, last and quiet: the plan's own units on a plan, money only for a bot known to run
 * on the person's own key, and its tokens for a person who has every step on show. Nothing until the
 * run says it.
 */
function Usage({ view, plan, t }: { view: ActivityView; plan: boolean | undefined; t: T }) {
  const id = useId();
  const full = useLocalStore(stepsShown) === 'full';
  const { usage } = view;
  const money = plan === false;
  if (!usage || !(full || money || usage.planUnits.length > 0)) return null;
  return (
    <div role="group" aria-labelledby={id} className="run-usage">
      <p id={id} className="run-usage-title">
        {t('runPanelUsage')}
      </p>
      <dl>
        {full && (
          <>
            <div>
              <dt>{t('runPanelTokens')}</dt>
              <dd>{COUNT.format(usage.inputTokens + usage.outputTokens)}</dd>
            </div>
            <div>
              <dt>{t('runPanelIn')}</dt>
              <dd>{COUNT.format(usage.inputTokens)}</dd>
            </div>
            <div>
              <dt>{t('runPanelOut')}</dt>
              <dd>{COUNT.format(usage.outputTokens)}</dd>
            </div>
            <div>
              <dt>{t('runPanelCache')}</dt>
              <dd>{COUNT.format(usage.cacheTokens)}</dd>
            </div>
          </>
        )}
        {money &&
          (usage.costUsd === null ? (
            <div>
              <dt>{t('runPanelCost')}</dt>
              <dd>{t('runPanelNotReported')}</dd>
            </div>
          ) : (
            <div>
              <dt>{t('runPanelCost')}</dt>
              <dd data-cost-estimated={usage.costEstimated ? 'true' : undefined}>
                <bdi>{markEstimate(formatCost(usage.costUsd), usage.costEstimated)}</bdi>
                {usage.costEstimated && <span className="run-usage-note"> {t('costEstimatedWord')}</span>}
              </dd>
            </div>
          ))}
        {usage.planUnits.length > 0 && (
          <div>
            <dt>{t('runPanelPlanUse')}</dt>
            <dd>
              <bdi>{planUnitsText(usage.planUnits)}</bdi>
            </dd>
          </div>
        )}
      </dl>
    </div>
  );
}

// ---------- The steps ----------

/** Statuses the step's icon shows on its own; their words are kept for a screen reader. */
const QUIET: ReadonlySet<StepStatus> = new Set<StepStatus>(['done', 'active', 'running']);

/**
 * One step on one line: what it did, what it was about, and how long it took. A tool's line opens to
 * the tool's own name and the whole of what it was given to work on.
 */
function Step({ step, active, t }: { step: StepView; active: boolean; t: T }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const about = step.tool?.target ?? step.summary;
  const line = (
    <>
      <span className="run-step-title">{stepTitle(step, t)}</span>
      {about && (
        <>
          {' '}
          <bdi className="run-step-target" dir="ltr" translate="no" title={about}>
            {about}
          </bdi>
        </>
      )}
    </>
  );
  return (
    <li className="run-step" data-kind={step.kind} data-status={step.status} aria-current={active ? 'step' : undefined}>
      <span className="run-step-node">
        <StepNode step={step} active={active} />
      </span>
      {step.tool ? (
        <button type="button" className="run-step-line run-step-toggle" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen((o) => !o)}>
          {line}
        </button>
      ) : (
        <p className="run-step-line">{line}</p>
      )}{' '}
      {step.kind !== 'end' && (
        <span className={QUIET.has(step.status) ? 'sr-only' : 'run-step-status'} data-status={step.status}>
          {t(STATUS_COPY[step.status])}
        </span>
      )}
      {step.ms !== null && <span className="run-step-time">{formatLatency(step.ms)}</span>}
      {step.tool && open && (
        <p id={id} className="run-step-detail" dir="ltr" translate="no">
          <span>{step.tool.name}</span>
          {about && <span>{about}</span>}
        </p>
      )}
      {step.error && <p className="run-step-why">{t(WHY_COPY[step.error])}</p>}
    </li>
  );
}

/** Running, or how the run ended, in a word, with the run's clock beside it. */
function RunStateBadge({ view }: { view: ActivityView }) {
  const t = useT();
  const end = view.live ? null : view.steps.at(-1);
  return (
    <p className="run-state" data-state={end ? end.status : 'live'}>
      <span data-testid="run-state">{end ? t(STATUS_COPY[end.status]) : t('runStateLive')}</span>
      {view.startedAt !== null && (
        <>
          {' '}
          <span className="sr-only">{t('runPanelTime')}</span> <Elapsed view={view} />
        </>
      )}
    </p>
  );
}

/** P4-F1: the run panel shows one run; the logbook keeps every step of every run. */
export function LogbookLink({ onOpen }: { onOpen: () => void }) {
  const t = useT();
  return (
    <button type="button" className="btn btn-quiet btn-small run-logbook" onClick={onOpen}>
      <LineIcon name="logbook" size={16} />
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
      <h4 className="run-turns-label">{t('roomTurnAnswering')}</h4>
      <ul className="run-turn-list">{row(turn.botId, true)}</ul>
      {turn.queued.length > 0 && (
        <>
          <h4 className="run-turns-label">{t('roomTurnQueued')}</h4>
          <ol className="run-turn-list">{turn.queued.map((id) => row(id, false))}</ol>
        </>
      )}
    </section>
  );
}

interface RunViewProps {
  snap: RunPanelSnapshot & { view: ActivityView };
  onStop: (threadId: string | null) => void;
  /** P4-F1: the quiet way to the logbook, under the steps (every past step lives there). */
  onOpenLogbook?: (() => void) | undefined;
}

/**
 * Everything the panel says about one run: how it stands and its clock with a way to stop it, whose
 * turn it is in a room, its steps, and last what it used.
 */
export function RunView({ snap, onStop, onOpenLogbook }: RunViewProps) {
  const t = useT();
  const { view, threadId } = snap;
  // The run a stop was asked for: its button says so until the run ends.
  const [stopFor, setStopFor] = useState<string | null>(null);
  const stopping = view.live && stopFor === view.key;
  const stoppable = view.live && threadId !== null;
  return (
    <>
      <div className="run-head">
        <div className="run-headline">
          <h3 className="run-title">{t('runPanelTitle')}</h3>
          <RunStateBadge view={view} />
        </div>
        {stoppable && (
          <button
            type="button"
            className="btn btn-small run-stop"
            aria-disabled={stopping}
            onClick={() => {
              if (stopping) return;
              setStopFor(view.key);
              onStop(threadId);
            }}
          >
            {stopping ? t('runPanelStopping') : t('runPanelStop')}
          </button>
        )}
      </div>
      {view.turn && view.live && <Turns turn={view.turn} speakers={snap.speakers ?? []} />}
      <ol className="run-steps" aria-label={t('runPanelSteps')}>
        {view.steps.map((step, i) => (
          <Step key={step.id} step={step} active={i === view.activeIndex} t={t} />
        ))}
      </ol>
      <Usage view={view} plan={snap.plan} t={t} />
      {onOpenLogbook && <LogbookLink onOpen={onOpenLogbook} />}
      <p role="status" aria-live="polite" className="sr-only">
        {announcement(view, t)}
      </p>
    </>
  );
}
