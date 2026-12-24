import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react';
import { useT } from '../i18n';
import type { ActivityView } from '../chat/activity';
import type { ShellLayout } from '../shell/useShellLayout';
import { LineIcon } from '../icons/LineIcon';
import { WorkMark } from '../states/WorkMark';
import { StepNode } from './StepNode';
import { LogbookLink, RunStateBadge, RunView, STATUS_COPY, stepTitle } from './RunView';
import type { Speaker } from '../rooms/RoomSky';

export { Elapsed, formatClock } from './RunView';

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
  /**
   * Who pays for the run: true, the bot's plan (no money is shown); false, the person's own key (its
   * cost is shown, or said not to be reported). Left out until the chat knows: no money is shown.
   */
  plan?: boolean;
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
        next.speakers === current.speakers &&
        next.plan === current.plan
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

interface BodyProps {
  snap: RunPanelSnapshot;
  /** title: heading and state. state: the state only (the drawer has its own title). none: the folding panel's own row shows it. */
  head: 'title' | 'state' | 'none';
  onStop: (threadId: string | null) => void;
  onOpenLogbook?: (() => void) | undefined;
}

function PanelBody({ snap, head, onStop, onOpenLogbook }: BodyProps) {
  const t = useT();
  const { view } = snap;
  if (view) return <RunView snap={{ ...snap, view }} head={head !== 'none'} title={head === 'title'} onStop={onStop} onOpenLogbook={onOpenLogbook} />;
  return (
    <>
      <p className="run-empty">{t(snap.hasHistory ? 'runPanelEmptyHistory' : 'runPanelEmpty')}</p>
      {onOpenLogbook && <LogbookLink onOpen={onOpenLogbook} />}
    </>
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
      <PanelBody snap={snap} head="title" onStop={onStop} onOpenLogbook={onOpenLogbook} />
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
          className="btn run-fold-toggle"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((o) => !o)}
        >
          {live ? <WorkMark state="working" /> : <LineIcon name="plan" />}
          <span className="run-fold-label">{t('runPanelToggle')}</span>
        </button>
        {open && snap.view && <RunStateBadge view={snap.view} />}
      </div>
      {/* Folded: the run in miniature, one mark per step. The button carries the words. */}
      {!open && snap.view && (
        <div className="run-fold-mini" aria-hidden="true">
          {snap.view.steps.map((step) => (
            <StepNode key={step.id} step={step} />
          ))}
        </div>
      )}
      <div id={bodyId} className="run-fold-body" hidden={!open}>
        {open && <PanelBody snap={snap} head="none" onStop={onStop} onOpenLogbook={onOpenLogbook} />}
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
  // An approval that arrives while the drawer is open takes the focus to its card, under the drawer.
  // The drawer is modal, so it takes it back; only a dialog opened over it may keep it.
  useEffect(() => {
    if (!shown) return;
    const onFocusIn = (e: FocusEvent) => {
      const to = e.target as HTMLElement;
      if (to === opener.current || dialog.current?.contains(to)) return;
      if (!to.closest('[role="dialog"], [role="alertdialog"], dialog')) closer.current?.focus();
    };
    document.addEventListener('focusin', onFocusIn);
    return () => document.removeEventListener('focusin', onFocusIn);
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
          {active && <StepNode step={active} active={view.live} />}
        </span>
        <p className="run-strip-text">
          <span className="run-strip-step">{active ? stepTitle(active, t) : ''}</span>
          {active && active.kind !== 'end' && (
            <span className="run-step-status" data-status={active.status}>
              {t(STATUS_COPY[active.status])}
            </span>
          )}
        </p>
        <button
          ref={opener}
          type="button"
          className="btn run-strip-open"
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
              <button ref={closer} type="button" className="btn run-drawer-close" onClick={close}>
                {t('runPanelClose')}
              </button>
            </div>
            <SidePanel mode="drawer">
              <PanelBody
                snap={snap}
                head="state"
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
