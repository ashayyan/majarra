import { useSyncExternalStore } from 'react';
import { useT } from '../i18n';
import type { ActivityView } from '../chat/activity';
import { LogbookLink, RunView } from './RunView';
import type { Speaker } from '../rooms/RoomSky';
import { EmptyNote } from '../states/Blocks';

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
  const { view } = snap;
  return (
    <section className="run-panel" aria-label={t('runPanelLabel')}>
      {view ? (
        <RunView snap={{ ...snap, view }} onStop={onStop} onOpenLogbook={onOpenLogbook} />
      ) : (
        <>
          <EmptyNote icon="time">{t(snap.hasHistory ? 'runPanelEmptyHistory' : 'runPanelEmpty')}</EmptyNote>
          {onOpenLogbook && <LogbookLink onOpen={onOpenLogbook} />}
        </>
      )}
    </section>
  );
}
