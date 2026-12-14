import {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useLocale, useT, type Locale, type MessageKey } from '../i18n';
import { fillTemplate } from '../galaxy/model';
import { formatCost, formatLatency } from '../chat/replyMeta';
import { markEstimate, planUnitsText } from '../usage/format';
import type { ActivityView, StepStatus, StepView } from '../chat/activity';
import type { EngineErrorCode } from '../chat/chatState';
import type { ToolKind } from '../chat/tools';
import { PixelIcon, SaduBand, Suhail } from '../sprites';
import { SHORTCUTS } from '../keymap/keymap';
import { StepNode, type NodeShape, type NodeTone } from './StepNode';
import type { Speaker } from '../rooms/RoomSky';

/**
 * Run panel / Activity view (UX-4, docs/UX.md §2): every step of the open thread's current or
 * last run, as a pixel orbit with Suhail standing on the active step, plus the run's time, usage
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

// ---------- Layout mode ----------

/**
 * Activity is a drawer at every width (UX-10, DESIGN.md F6): the thread keeps the whole column, and a
 * run line under the title bar says where the run is. Its button, or Ctrl+Shift+A, opens the drawer.
 */
const ACTIVITY_OPENER = 'data-run-open';

/** Ctrl+Shift+A: open the Activity drawer from the run line. False when there is no run to show. */
export function openActivity(): boolean {
  const opener = document.querySelector<HTMLButtonElement>(`[${ACTIVITY_OPENER}]`);
  opener?.click();
  return opener !== null;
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

// ---------- Pixels ----------

const TOOL_TONE: Record<ToolKind, NodeTone> = { file: 'oasis', search: 'sky', web: 'sky', shell: 'rose', other: 'sand' };

function nodeShape(step: StepView): NodeShape {
  switch (step.kind) {
    case 'thinking':
      return { kind: 'star' };
    case 'reply':
      return { kind: 'planet', tone: 'sand' };
    case 'tool':
      return { kind: 'planet', tone: TOOL_TONE[step.tool?.kind ?? 'other'] };
    case 'approval':
      return {
        kind: 'gate',
        core: step.status === 'approved' ? 'oasis' : step.status === 'denied' ? 'ember' : step.status === 'waiting' ? 'none' : 'muted',
      };
    case 'end':
      return step.status === 'completed' ? { kind: 'planet', tone: 'oasis' } : step.status === 'error' ? { kind: 'planet', tone: 'ember' } : { kind: 'halt' };
  }
}

// ---------- Numbers ----------

const COUNT = new Intl.NumberFormat('en-US');

/** Run time as m:ss (h:mm:ss past an hour), Latin digits like every number in the app. */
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
function Elapsed({ view }: { view: ActivityView }) {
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
    <span ref={ref} className="num-pixel num-pixel--secondary run-meter-value" data-testid="run-elapsed">
      {live ? null : formatClock(elapsedMs ?? 0)}
    </span>
  );
}

function Usage({ view, t, locale }: { view: ActivityView; t: T; locale: Locale }) {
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
            <span className="num-pixel num-pixel--secondary run-meter-value">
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
                <bdi>{planUnitsText(usage.planUnits, locale)}</bdi>
              </dd>
            </div>
          )}
        </dl>
      )}
    </div>
  );
}

// ---------- Timeline ----------

function Step({ step, active, locale, t }: { step: StepView; active: boolean; locale: Locale; t: T }) {
  const waiting = step.status === 'waiting';
  return (
    <li
      className="run-step"
      data-kind={step.kind}
      data-status={step.status}
      aria-current={active ? 'step' : undefined}
    >
      <span className="run-step-node">
        {active ? (
          <Suhail state={waiting ? 'idle' : 'thinking'} scale={2} className="run-step-suhail" />
        ) : (
          <StepNode shape={nodeShape(step)} />
        )}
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
            {step.ms !== null && <span className="run-step-time num-small">{formatLatency(step.ms, locale)}</span>}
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
      <span className="run-state-mark" aria-hidden="true" />
      {end ? t(STATUS_COPY[end.status]) : t('runStateLive')}
    </p>
  );
}

interface BodyProps {
  snap: RunPanelSnapshot;
  /** title: heading and state. state: the state only (the drawer has its own title). none: the folding panel's own row shows it. */
  head: 'title' | 'state' | 'none';
  /** Announce step changes (the panel is on screen). */
  speak: boolean;
  onStop: (threadId: string | null) => void;
  /** P4-F1: the quiet way to the logbook, under the steps (every past step lives there). */
  onOpenLogbook?: (() => void) | undefined;
}

function PanelBody({ snap, head, speak, onStop, onOpenLogbook }: BodyProps) {
  const t = useT();
  const locale = useLocale();
  const { view, threadId, hasHistory } = snap;
  // The run a stop was asked for: its button says so until the run ends.
  const [stopFor, setStopFor] = useState<string | null>(null);
  const stopping = view !== null && view.live && stopFor === view.key;

  return (
    <>
      {(head === 'title' || (head === 'state' && view)) && (
        <div className="run-head">
          {head === 'title' && <h2 className="run-title">{t('runPanelTitle')}</h2>}
          {view && <RunStateBadge view={view} />}
        </div>
      )}
      {view ? (
        <>
          <Usage view={view} t={t} locale={locale} />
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
              <Step key={step.id} step={step} active={i === view.activeIndex} locale={locale} t={t} />
            ))}
          </ol>
        </>
      ) : (
        <div className="run-empty">
          <Suhail scale={3} className="run-empty-star" />
          <p className="run-empty-text">{t(hasHistory ? 'runPanelEmptyHistory' : 'runPanelEmpty')}</p>
          <SaduBand className="run-empty-sadu" scale={2} />
        </div>
      )}
      {onOpenLogbook && <LogbookLink onOpen={onOpenLogbook} />}
      {/* Only once there is a run: an empty thread has nothing to announce (and Stop all shows no result). */}
      {speak && view && (
        <p role="status" aria-live="polite" className="sr-only">
          {announcement(view, t)}
        </p>
      )}
    </>
  );
}

/** P4-F1: the run panel shows one run; the logbook keeps every step of every run. */
function LogbookLink({ onOpen }: { onOpen: () => void }) {
  const t = useT();
  return (
    <button type="button" className="run-logbook" onClick={onOpen}>
      <PixelIcon name="time" scale={2} />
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
        <span className="speaker-planet" data-planet={s?.avatar ?? 'none'} aria-hidden="true" />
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

// ---------- Modes ----------

interface RunPanelProps {
  store: RunPanelStore;
  /** "Stop this run": cancel the run of this thread (run.cancel). */
  onStop: (threadId: string | null) => void;
  /** P4-F1: open the logbook. Without it (no app bridge) the panel has no logbook link. */
  onOpenLogbook?: () => void;
}

export function RunPanel({ store, onStop, onOpenLogbook }: RunPanelProps) {
  const snap = useSyncExternalStore(store.subscribe, store.get, store.get);
  return <RunDrawer snap={snap} onStop={onStop} onOpenLogbook={onOpenLogbook} />;
}

interface ModeProps {
  snap: RunPanelSnapshot;
  onStop: (threadId: string | null) => void;
  onOpenLogbook?: (() => void) | undefined;
}

/** The drawer's body: the panel itself, not a card on a card. */
function SidePanel({ children }: { children: ReactNode }) {
  const t = useT();
  return (
    <aside className="run-panel" data-mode="drawer" aria-label={t('runPanelLabel')}>
      {children}
    </aside>
  );
}

const FOCUSABLE = 'button:not([disabled]), [href], input, textarea, select, [tabindex]:not([tabindex="-1"])';

/** The run line says where the run is; its button opens the whole panel as a modal drawer, closed by default. */
function RunDrawer({ snap, onStop, onOpenLogbook }: ModeProps) {
  const t = useT();
  // The run, and the wait on the person, the drawer was opened for. Another run or thread closes it, and
  // so does a new approval: its card in the thread takes the focus (on Deny) and must not sit under the drawer.
  const [openFor, setOpenFor] = useState<{ key: string; wait: string } | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const closer = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const view = snap.view;
  const active = view ? (view.live ? view.steps[view.activeIndex] : view.steps.at(-1)) : undefined;
  const wait = view?.live && active?.status === 'waiting' ? active.id : '';

  const shown = view !== null && openFor?.key === view.key && (wait === '' || openFor.wait === wait);
  useLayoutEffect(() => {
    if (shown) closer.current?.focus();
  }, [shown]);

  if (!view) return null;

  const close = () => {
    setOpenFor(null);
    opener.current?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      // Handled here: the app keymap must not take Esc as "cancel the run".
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (e.key !== 'Tab' || !dialog.current) return;
    const items = [...dialog.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    const first = items[0];
    const last = items.at(-1);
    if (!first || !last) return;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <>
      <div className="run-strip" data-state={view.live ? 'live' : 'ended'}>
        <span className="run-strip-node">
          {view.live ? (
            <Suhail state={active?.status === 'waiting' ? 'idle' : 'thinking'} scale={2} />
          ) : (
            active && <StepNode shape={nodeShape(active)} />
          )}
        </span>
        <p className="run-strip-text">
          <span className="run-strip-step">{active ? stepTitle(active, t) : ''}</span>
          {active && active.kind !== 'end' && (
            <span className="run-step-status" data-status={active.status}>
              <span className="run-step-mark" aria-hidden="true" />
              {t(STATUS_COPY[active.status])}
            </span>
          )}
        </p>
        <button
          ref={opener}
          type="button"
          className="btn btn-ghost run-strip-open"
          aria-haspopup="dialog"
          aria-expanded={shown}
          aria-keyshortcuts={SHORTCUTS.openActivity.aria}
          {...{ [ACTIVITY_OPENER]: '' }}
          onClick={() => setOpenFor({ key: view.key, wait })}
        >
          {t('runPanelShow')}
        </button>
      </div>
      {shown && (
        <>
          <div className="run-drawer-backdrop" aria-hidden="true" onClick={close} />
          <div
            ref={dialog}
            role="dialog"
            aria-modal="true"
            aria-label={t('runPanelLabel')}
            className="run-drawer"
            onKeyDown={onKeyDown}
          >
            <div className="run-drawer-head">
              <h2 className="run-title">{t('runPanelTitle')}</h2>
              <button ref={closer} type="button" className="btn btn-ghost run-drawer-close" onClick={close}>
                {t('runPanelClose')}
              </button>
            </div>
            <SidePanel>
              <PanelBody
                snap={snap}
                head="state"
                speak
                onStop={onStop}
                // The drawer closes first: the logbook takes the whole column.
                onOpenLogbook={
                  onOpenLogbook &&
                  (() => {
                    setOpenFor(null);
                    onOpenLogbook();
                  })
                }
              />
            </SidePanel>
          </div>
        </>
      )}
    </>
  );
}
