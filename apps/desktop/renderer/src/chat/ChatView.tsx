import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import type { MajarraBridge } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { Message } from '../messages/Message';
import { createThread, getThread, readRunEvent, sendPrompt } from './api';
import { chatReducer, initialChat, type EngineErrorCode } from './chatState';

const RUN_ERROR_COPY: Record<EngineErrorCode, MessageKey> = {
  AUTH_REQUIRED: 'runErrAuth',
  RATE_LIMITED: 'runErrRateLimited',
  NETWORK: 'runErrNetwork',
  ENGINE_CRASHED: 'runErrCrashed',
  INVALID_OUTPUT: 'runErrInvalidOutput',
  UNKNOWN: 'runErrUnknown',
};

const NOTICE_COPY = { writing: 'chatWriting', done: 'chatReplyDone', cancelled: 'chatCancelled' } as const;

interface ChatViewProps {
  bridge: MajarraBridge | null;
  /** null starts a new thread; the first prompt creates it. */
  threadId: string | null;
  /** Shown until thread.get answers, so a picked thread has its name at once. */
  title?: string | undefined;
  onThreadCreated?: ((threadId: string) => void) | undefined;
  /** A run finished: the thread list can refresh its order. */
  onActivity?: (() => void) | undefined;
  onNewChat?: (() => void) | undefined;
}

/**
 * P1-F1b: one thread with live streamed replies. The prompt goes out on thread.send and the
 * reply streams in on run.event. Only the start and end of a reply are announced (status
 * line), never each delta, so screen readers are not flooded.
 */
export function ChatView({ bridge, threadId, title, onThreadCreated, onActivity, onNewChat }: ChatViewProps) {
  const t = useT();
  const headingId = useId();
  const [state, dispatch] = useReducer(chatReducer, threadId, initialChat);
  const [draft, setDraft] = useState('');
  const [loadedTitle, setLoadedTitle] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  // The thread events belong to. Updated before paint so a run started from a new thread
  // is never filtered out by a stale id.
  const threadRef = useRef(state.threadId);
  useLayoutEffect(() => {
    threadRef.current = state.threadId;
  }, [state.threadId]);

  const live = Boolean(bridge?.onRunEvent);

  useEffect(() => {
    if (!bridge?.onRunEvent) return;
    return bridge.onRunEvent((payload) => {
      const read = readRunEvent(payload);
      if (!read || read.threadId !== threadRef.current) return;
      dispatch({ type: 'event', event: read.event });
    });
  }, [bridge]);

  // A thread this view created already holds everything said in it; loading it again would
  // race the reply that is streaming in.
  const createdHere = useRef<string | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);

  useEffect(() => {
    if (!bridge || !threadId || threadId === createdHere.current) return;
    let current = true;
    void getThread(bridge, threadId).then((r) => {
      if (!current) return;
      if (r.ok) {
        setLoadedTitle(r.thread.title);
        dispatch({ type: 'loaded', messages: r.thread.messages });
      } else {
        dispatch({ type: 'loadFailed' });
      }
    });
    return () => {
      current = false;
    };
  }, [bridge, threadId, attempt]);

  const notify = useEffectEvent(() => onActivity?.());
  const finished = state.notice === 'done' || state.notice === 'cancelled' || state.runError !== null;
  useEffect(() => {
    if (finished) notify();
  }, [finished]);

  const running = state.run !== null;
  const canSend = live && !running && state.load === 'ready' && draft.trim() !== '';

  const submit = useCallback(async () => {
    if (!bridge || !canSend) return;
    const text = draft;
    const localId = `local-${crypto.randomUUID()}`;
    setDraft('');
    dispatch({ type: 'submit', localId, text });
    // A click on Send would leave focus on the button; the next prompt starts in the box.
    boxRef.current?.focus();
    const giveBack = (code: string) => {
      dispatch({ type: 'sendFailed', localId, code });
      setDraft((now) => (now === '' ? text : now));
    };
    let id = state.threadId;
    if (!id) {
      const created = await createThread(bridge, text);
      if (!created.ok) return giveBack(created.code);
      id = created.threadId;
      threadRef.current = id;
      createdHere.current = id;
      setCreatedId(id);
      dispatch({ type: 'created', threadId: id });
      onThreadCreated?.(id);
    }
    const sent = await sendPrompt(bridge, id, text);
    if (!sent.ok) giveBack(sent.code);
  }, [bridge, canSend, draft, state.threadId, onThreadCreated]);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    void submit();
  };

  const retry = () => {
    dispatch({ type: 'reload' });
    setAttempt((n) => n + 1);
  };

  if (!bridge || !live) {
    return (
      <section className="card chat" aria-labelledby={headingId}>
        <h2 id={headingId} className="title">
          {t('chatNew')}
        </h2>
        <p className="muted">{t('chatUnavailable')}</p>
      </section>
    );
  }

  const heading = loadedTitle ?? title ?? (threadId && threadId !== createdId ? '' : t('chatNew'));
  const status =
    state.load === 'loading' ? t('chatLoading') : state.notice ? t(NOTICE_COPY[state.notice]) : '';
  const alert = state.runError
    ? t(RUN_ERROR_COPY[state.runError])
    : state.sendError === 'BUSY'
      ? t('chatBusy')
      : state.sendError
        ? t('chatSendFailed')
        : null;
  const boxId = `${headingId}-box`;
  const hintId = `${headingId}-hint`;

  return (
    <section className="card chat" aria-labelledby={headingId} aria-busy={state.load === 'loading' || running}>
      <header className="chat-head">
        <h2 id={headingId} className="title chat-title">
          <bdi>{heading}</bdi>
        </h2>
        {threadId && onNewChat && (
          <button type="button" className="btn btn-ghost" onClick={onNewChat}>
            {t('chatNew')}
          </button>
        )}
      </header>

      {state.load === 'error' && (
        <div role="alert" className="chat-alert">
          <p className="sand">{t('chatLoadError')}</p>
          <button type="button" className="btn btn-ghost" onClick={retry}>
            {t('retry')}
          </button>
        </div>
      )}

      {state.load === 'ready' && state.messages.length === 0 && !state.run?.text && (
        <p className="muted chat-empty">{t('chatEmpty')}</p>
      )}

      {(state.messages.length > 0 || Boolean(state.run?.text)) && (
        <ul className="chat-log" aria-label={t('chatMessages')}>
          {state.messages.map((m) => (
            <li key={m.id} className={`chat-row chat-row--${m.role}`}>
              <Message role={m.role} text={m.text} />
            </li>
          ))}
          {state.run?.text && (
            <li className="chat-row chat-row--assistant">
              <Message role="assistant" text={state.run.text} streaming />
            </li>
          )}
        </ul>
      )}

      <p role="status" className="muted small chat-notice">
        {status}
      </p>

      {alert && (
        <p role="alert" className="sand chat-alert">
          {alert}
        </p>
      )}

      <form className="chat-composer" onSubmit={onSubmit}>
        <label htmlFor={boxId} className="chat-label">
          {t('chatPromptLabel')}
        </label>
        <textarea
          id={boxId}
          ref={boxRef}
          className="chat-box"
          dir="auto"
          rows={3}
          value={draft}
          aria-describedby={hintId}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className="chat-actions">
          <p id={hintId} className="muted small">
            {t('chatPromptHint')}
          </p>
          <button type="submit" className="btn btn-primary" aria-disabled={!canSend}>
            {t('chatSend')}
          </button>
        </div>
      </form>
    </section>
  );
}
