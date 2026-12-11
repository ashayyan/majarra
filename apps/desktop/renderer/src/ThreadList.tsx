import { useCallback, useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { listThreads, onThreadUpdated, type MajarraBridge, type ThreadSummary } from './bridge';
import { useLocale, useT, type Locale } from './i18n';
import { Skeleton } from './states/Skeleton';

type State =
  | { kind: 'loading' }
  | { kind: 'ready'; threads: ThreadSummary[] }
  | { kind: 'error' }
  | { kind: 'unavailable' }
  | { kind: 'notReady' };

const DATE_FORMAT: Record<Locale, Intl.DateTimeFormat> = {
  ar: new Intl.DateTimeFormat('ar-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short' }),
  en: new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }),
};

function formatWhen(iso: string, locale: Locale): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : DATE_FORMAT[locale].format(date);
}

interface ThreadListProps {
  bridge: MajarraBridge | null;
  /** When given, each row is a button that opens the thread in the chat view. */
  onSelect?: ((thread: ThreadSummary) => void) | undefined;
  selectedId?: string | null;
  /** Bump to read the list again (a thread was created or got a reply). */
  reloadKey?: number;
  /** Each list read that succeeds, in rail order (UX-5: Ctrl+1..9 and the palette use it). */
  onLoaded?: ((threads: readonly ThreadSummary[]) => void) | undefined;
}

function ThreadRow({ thread, locale }: { thread: ThreadSummary; locale: Locale }) {
  return (
    <>
      <span className="thread-title" data-testid="thread-title">
        <bdi>{thread.title}</bdi>
      </span>
      <time className="thread-time muted small" dateTime={thread.updatedAt}>
        {formatWhen(thread.updatedAt, locale)}
      </time>
    </>
  );
}

export function ThreadList({ bridge, onSelect, selectedId = null, reloadKey = 0, onLoaded }: ThreadListProps) {
  const t = useT();
  const locale = useLocale();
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
      if (result.ok) loaded(result.threads);
      setAnswer({
        bridge,
        attempt,
        state: result.ok
          ? { kind: 'ready', threads: result.threads }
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
      loaded(threads);
    });
  }, [bridge]);

  const state: State = !bridge
    ? { kind: 'unavailable' }
    : answer && answer.bridge === bridge && answer.attempt === attempt
      ? answer.state
      : { kind: 'loading' };

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return (
    <section className="card threads" aria-labelledby={headingId} aria-busy={state.kind === 'loading'}>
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
        <div role="alert" className="threads-error">
          <p className="sand">{t('threadsError')}</p>
          <button type="button" className="btn btn-ghost" onClick={retry}>
            {t('retry')}
          </button>
        </div>
      )}

      {state.kind === 'ready' && state.threads.length === 0 && <p className="muted">{t('threadsEmpty')}</p>}

      {state.kind === 'ready' && state.threads.length > 0 && (
        <ul className="thread-list" aria-labelledby={headingId}>
          {state.threads.map((thread) => (
            <li key={thread.id} className="thread-item">
              {onSelect ? (
                <button
                  type="button"
                  className="thread-pick"
                  aria-current={thread.id === selectedId ? 'true' : undefined}
                  onClick={() => onSelect(thread)}
                >
                  <ThreadRow thread={thread} locale={locale} />
                </button>
              ) : (
                <ThreadRow thread={thread} locale={locale} />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
