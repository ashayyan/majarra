import {
  useId,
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
import type { ShellLayout } from '../shell/useShellLayout';
import { PixelIcon, SaduBand, Suhail } from '../sprites';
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

/** ≥ 1280: a side panel. 1024–1279: a side panel that folds to a strip. < 1024: a drawer. */
export type RunPanelMode = 'side' | 'collapsible' | 'drawer';

const ROOMY = '(min-width: 1280px)';
const roomyList = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(ROOMY) : null);
const subscribeRoomy = (onChange: () => void) => {
  const l = roomyList();
  l?.addEventListener?.('change', onChange);
  return () => l?.removeEventListener?.('change', onChange);
};
// No matchMedia (old test DOMs): assume the desktop window, like useShellLayout.
const readRoomy = () => roomyList()?.matches ?? true;

function useRunPanelMode(layout: ShellLayout): RunPanelMode {
  const roomy = useSyncExternalStore(subscribeRoomy, readRoomy, () => true);
  if (layout !== 'wide') return 'drawer';
  return roomy ? 'side' : 'collapsible';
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
    <span ref={ref} className="num-display num-display--secondary run-meter-value" data-testid="run-elapsed">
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
            <span className="num-display num-display--secondary run-meter-value">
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
  layout: ShellLayout;
  /** "Stop this run": cancel the run of this thread (run.cancel). */
  onStop: (threadId: string | null) => void;
  /** P4-F1: open the logbook. Without it (no app bridge) the panel has no logbook link. */
  onOpenLogbook?: () => void;
}

export function RunPanel({ store, layout, onStop, onOpenLogbook }: RunPanelProps) {
  const snap = useSyncExternalStore(store.subscribe, store.get, store.get);
  const mode = useRunPanelMode(layout);
  if (mode === 'drawer') return <RunDrawer snap={snap} onStop={onStop} onOpenLogbook={onOpenLogbook} />;
  // With no run yet there is nothing to show but a hint, so even a roomy window keeps the strip and
  // gives the chat (and its empty state) the width. The full panel opens with the first run.
  if (mode === 'collapsible' || snap.view === null) return <FoldingPanel snap={snap} onStop={onStop} onOpenLogbook={onOpenLogbook} />;
  return (
    <SidePanel mode="side">
      <PanelBody snap={snap} head="title" speak onStop={onStop} onOpenLogbook={onOpenLogbook} />
    </SidePanel>
  );
}

interface ModeProps {
  snap: RunPanelSnapshot;
  onStop: (threadId: string | null) => void;
  onOpenLogbook?: (() => void) | undefined;
}

function SidePanel({ mode, open, children }: { mode: RunPanelMode; open?: boolean; children: ReactNode }) {
  const t = useT();
  return (
    <aside className="run-panel" data-mode={mode} data-open={open === undefined ? undefined : String(open)} aria-label={t('runPanelLabel')}>
      {children}
    </aside>
  );
}

/** 1024–1279: the panel folds to a strip with Suhail on it; a disclosure button opens it. */
function FoldingPanel({ snap, onStop, onOpenLogbook }: ModeProps) {
  const t = useT();
  const bodyId = useId();
  const [open, setOpen] = useState(false);
  const live = snap.view?.live ?? false;
  return (
    <SidePanel mode="collapsible" open={open}>
      <div className="run-head run-fold">
        <button
          type="button"
          className="btn btn-ghost run-fold-toggle"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((o) => !o)}
        >
          <Suhail state={live ? 'thinking' : 'idle'} scale={2} className="run-fold-star" />
          <span className="run-fold-label">{t('runPanelToggle')}</span>
        </button>
        {open && snap.view && <RunStateBadge view={snap.view} />}
      </div>
      {/* Folded: the run's orbit in miniature, one node per step. The button carries the words. */}
      {!open && snap.view && (
        <div className="run-fold-mini" aria-hidden="true">
          {snap.view.steps.map((step) => (
            <StepNode key={step.id} shape={nodeShape(step)} />
          ))}
        </div>
      )}
      <div id={bodyId} className="run-fold-body" hidden={!open}>
        {open && <PanelBody snap={snap} head="none" speak onStop={onStop} onOpenLogbook={onOpenLogbook} />}
      </div>
    </SidePanel>
  );
}

const FOCUSABLE = 'button:not([disabled]), [href], input, textarea, select, [tabindex]:not([tabindex="-1"])';

/** < 1024: a strip says where the run is; its button opens the whole panel as a modal drawer. */
function RunDrawer({ snap, onStop, onOpenLogbook }: ModeProps) {
  const t = useT();
  // The run the drawer was opened for: another run or thread closes it.
  const [openFor, setOpenFor] = useState<string | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const closer = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const view = snap.view;

  const shown = view !== null && openFor === view.key;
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

  const active = view.live ? view.steps[view.activeIndex] : view.steps.at(-1);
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
          onClick={() => setOpenFor(view.key)}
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
            <SidePanel mode="drawer">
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
