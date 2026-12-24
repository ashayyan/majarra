import { useCallback, useEffect, useEffectEvent, useId, useRef, useState, type ReactNode } from 'react';
import { listThreads, onThreadUpdated, type MajarraBridge, type ThreadSummary } from './bridge';
import { useT } from './i18n';
import { dayAndClock } from './i18n/clock';
import { LineIcon } from './icons/LineIcon';
import { shortWhen } from './shell/shortWhen';
import { useMinute } from './shell/useMinute';
import { LoadError } from './states/Blocks';
import { Skeleton } from './states/Skeleton';

type State =
  | { kind: 'loading' }
  | { kind: 'ready'; threads: ThreadSummary[] }
  | { kind: 'error' }
  | { kind: 'unavailable' }
  | { kind: 'notReady' };

interface ThreadListProps {
  bridge: MajarraBridge | null;
  /** When given, each row is a button that opens the thread in the chat view. */
  onSelect?: ((thread: ThreadSummary) => void) | undefined;
  selectedId?: string | null;
  /** Bump to read the list again (a thread was created or got a reply). */
  reloadKey?: number;
  /** Each list read that succeeds, in rail order (UX-5: Ctrl+1..9 and the palette use it). */
  onLoaded?: ((threads: readonly ThreadSummary[]) => void) | undefined;
  /** What else a chat's row can do, put after the row. */
  menu?: ((thread: ThreadSummary) => ReactNode) | undefined;
}

/** A chat with the helpers its bot handed parts to (P8-B5). */
export interface ThreadGroup {
  readonly thread: ThreadSummary;
  readonly helpers: readonly ThreadSummary[];
}

/**
 * Puts each helper's chat under the chat that asked for it, keeping the list's order. A helper
 * whose chat is not in the list stands on its own.
 */
export function groupThreads(threads: readonly ThreadSummary[]): ThreadGroup[] {
  const ids = new Set(threads.map((t) => t.id));
  const helpers = new Map<string, ThreadSummary[]>();
  for (const t of threads) {
    if (t.parentThreadId === undefined || t.parentThreadId === t.id || !ids.has(t.parentThreadId)) continue;
    helpers.set(t.parentThreadId, [...(helpers.get(t.parentThreadId) ?? []), t]);
  }
  return threads
    .filter((t) => t.parentThreadId === undefined || t.parentThreadId === t.id || !ids.has(t.parentThreadId))
    .map((thread) => ({ thread, helpers: helpers.get(thread.id) ?? [] }));
}

/** The chats the person pinned first, the last one pinned on top; the rest keep their order. */
export function pinsFirst(threads: readonly ThreadSummary[]): ThreadSummary[] {
  return threads.toSorted((a, b) => (b.pinnedAt ?? '').localeCompare(a.pinnedAt ?? ''));
}

/** The rail's order: each chat, then its helpers. */
export function railOrder(threads: readonly ThreadSummary[]): ThreadSummary[] {
  return groupThreads(threads).flatMap((g) => [g.thread, ...g.helpers]);
}

function ThreadRow({ thread, helper = false }: { thread: ThreadSummary; helper?: boolean }) {
  const t = useT();
  const now = useMinute();
  return (
    <>
      <span className="thread-title" data-testid="thread-title">
        {helper && <span className="thread-helper muted small">{t('threadHelper')}: </span>}
        {thread.pinnedAt !== undefined && (
          <>
            <LineIcon name="pin" size={14} className="thread-pin" />
            <span className="sr-only">{t('chatPinned')}: </span>
          </>
        )}
        <bdi>{thread.title}</bdi>
      </span>
      <time className="thread-time muted small" dateTime={thread.updatedAt} title={dayAndClock(thread.updatedAt)}>
        {shortWhen(thread.updatedAt, now)}
      </time>
    </>
  );
}

function Pick({
  thread,
  onSelect,
  selectedId,
  helper = false,
  menu,
}: {
  thread: ThreadSummary;
  onSelect: ((thread: ThreadSummary) => void) | undefined;
  selectedId: string | null;
  helper?: boolean;
  menu: ThreadListProps['menu'];
}) {
  if (!onSelect) return <ThreadRow thread={thread} helper={helper} />;
  const pick = (
    <button
      type="button"
      className="thread-pick"
      title={thread.title}
      aria-current={thread.id === selectedId ? 'true' : undefined}
      data-thread={thread.id}
      onClick={() => onSelect(thread)}
    >
      <ThreadRow thread={thread} helper={helper} />
    </button>
  );
  if (!menu) return pick;
  return (
    <div className="side-row">
      {pick}
      <span className="side-acts">{menu(thread)}</span>
    </div>
  );
}

export function ThreadList({ bridge, onSelect, selectedId = null, reloadKey = 0, onLoaded, menu }: ThreadListProps) {
  const t = useT();
  const headingId = useId();
  const [attempt, setAttempt] = useState(0);
  // The answer is stored with the request it belongs to, so a new bridge or a retry
  // reads as loading until its own answer arrives (no setState inside the effect body).
  const [answer, setAnswer] = useState<{ bridge: MajarraBridge; attempt: number; state: State } | null>(null);
  const loaded = useEffectEvent((threads: readonly ThreadSummary[]) => onLoaded?.(threads));

  useEffect(() => {
    if (!bridge) return;
    let live = true;
    void listThreads(bridge).then((result) => {
      if (!live) return;
      const threads = result.ok ? pinsFirst(result.threads) : [];
      if (result.ok) loaded(railOrder(threads));
      setAnswer({
        bridge,
        attempt,
        state: result.ok
          ? { kind: 'ready', threads }
          : // Main answers NOT_IMPLEMENTED until thread storage lands: a retry can never help.
            result.code === 'NOT_IMPLEMENTED'
            ? { kind: 'notReady' }
            : { kind: 'error' },
      });
    });
    return () => {
      live = false;
    };
    // reloadKey only asks for a fresh read; the old list stays up until it answers.
  }, [bridge, attempt, reloadKey]);

  // A generated title (thread.updated) renames the row in place, and the shell hears the new list.
  const answerRef = useRef(answer);
  useEffect(() => {
    answerRef.current = answer;
  }, [answer]);
  useEffect(() => {
    if (!bridge) return;
    return onThreadUpdated(bridge, ({ threadId, title }) => {
      const prev = answerRef.current;
      if (prev?.bridge !== bridge || prev.state.kind !== 'ready') return;
      if (!prev.state.threads.some((t) => t.id === threadId && t.title !== title)) return;
      const threads = prev.state.threads.map((t) => (t.id === threadId ? { ...t, title } : t));
      const next = { ...prev, state: { kind: 'ready' as const, threads } };
      answerRef.current = next;
      setAnswer(next);
      loaded(railOrder(threads));
    });
  }, [bridge]);

  const state: State = !bridge
    ? { kind: 'unavailable' }
    : answer && answer.bridge === bridge && answer.attempt === attempt
      ? answer.state
      : { kind: 'loading' };

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return (
    <section className="threads" aria-labelledby={headingId} aria-busy={state.kind === 'loading'}>
      <h2 id={headingId} className="section-title">
        {t('threadsNav')}
      </h2>

      {state.kind === 'loading' && (
        <>
          <p role="status" className="sr-only">
            {t('threadsLoading')}
          </p>
          <Skeleton variant="list" />
        </>
      )}

      {state.kind === 'unavailable' && <p className="muted">{t('threadsUnavailable')}</p>}

      {state.kind === 'notReady' && <p className="muted">{t('threadsNotReady')}</p>}

      {state.kind === 'error' && (
        // Reading them again leaves the drawer open.
        <div data-keeps-drawer="">
          <LoadError onRetry={retry}>{t('threadsError')}</LoadError>
        </div>
      )}

      {state.kind === 'ready' && state.threads.length === 0 && <p className="muted">{t('threadsEmpty')}</p>}

      {state.kind === 'ready' && state.threads.length > 0 && (
        <ul className="thread-list" aria-labelledby={headingId}>
          {groupThreads(state.threads).map(({ thread, helpers }) => (
            <li key={thread.id} className="thread-item">
              <Pick thread={thread} onSelect={onSelect} selectedId={selectedId} menu={menu} />
              {helpers.length > 0 && (
                <ul className="thread-list thread-helpers" aria-label={t('threadHelpers')}>
                  {helpers.map((h) => (
                    <li key={h.id} className="thread-item thread-item-helper">
                      <Pick thread={h} onSelect={onSelect} selectedId={selectedId} helper menu={menu} />
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
