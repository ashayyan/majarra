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
  type ReactNode,
} from 'react';
import { onThreadUpdated, type MajarraBridge } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { Message } from '../messages/Message';
import { ApprovalCard } from '../approval/ApprovalCard';
import { riskClassFor } from '../approval/riskClass';
import {
  createThread,
  decideApproval,
  getThread,
  listPendingApprovals,
  readRunEvent,
  reportPaint,
  sendPrompt,
  type ApprovalDecision,
} from './api';
import {
  chatReducer,
  initialChat,
  runPhase,
  type ApprovalEntry,
  type EngineErrorCode,
  type ReplyMeta,
  type RunEvent,
  type RunPhase,
  type ToolEntry,
} from './chatState';
import { afterNextPaint, createFrameBatch } from './frameBatch';
import { activityView } from './activity';
import type { RunPanelSnapshot } from '../runpanel/RunPanel';
import { PREWARM_TYPING_DEBOUNCE_MS, prewarmerFor } from './prewarm';
import { fillTemplate, formatUsd } from '../galaxy/model';
import { Suhail } from '../sprites';
import { Skeleton } from '../states/Skeleton';
import { SuhailNote } from '../states/SuhailNote';
import { ChatEmpty } from './ChatEmpty';
import { ReplyChips } from './ReplyChips';
import { ToolRow, type ToolStatus } from './ToolRow';

const RUN_ERROR_COPY: Record<EngineErrorCode, MessageKey> = {
  AUTH_REQUIRED: 'runErrAuth',
  RATE_LIMITED: 'runErrRateLimited',
  NETWORK: 'runErrNetwork',
  ENGINE_CRASHED: 'runErrCrashed',
  INVALID_OUTPUT: 'runErrInvalidOutput',
  UNKNOWN: 'runErrUnknown',
};

const NOTICE_COPY = {
  writing: 'chatWriting',
  done: 'chatReplyDone',
  cancelled: 'chatCancelled',
  budget: 'chatBudgetStopped',
} as const;

const PHASE_COPY: Record<Exclude<RunPhase['kind'], 'tool'>, MessageKey> = {
  thinking: 'runThinking',
  writing: 'chatWriting',
  waiting: 'runWaiting',
};

/** A tool's status in words: its approval card, when it has one, says more than the run does. */
function toolStatus(tool: ToolEntry, approvals: readonly ApprovalEntry[]): ToolStatus {
  const gate = approvals.find((a) => a.toolCallId === tool.toolCallId);
  if (gate?.status === 'denied') return 'denied';
  if (tool.state === 'running' && (gate?.status === 'pending' || gate?.status === 'sending')) return 'waiting';
  return tool.state;
}

interface ReplyExtrasProps {
  tools: readonly ToolEntry[] | undefined;
  meta: ReplyMeta | undefined;
  approvals: readonly ApprovalEntry[];
  label: string;
}

/** Tool rows and chips under a reply; kept out of the message article so streaming markup holds. */
function ReplyExtras({ tools, meta, approvals, label }: ReplyExtrasProps) {
  return (
    <>
      {tools && tools.length > 0 && (
        <ul className="tool-list" aria-label={label}>
          {tools.map((tool) => (
            <li key={tool.toolCallId}>
              <ToolRow name={tool.name} input={tool.input} status={toolStatus(tool, approvals)} />
            </li>
          ))}
        </ul>
      )}
      {meta && <ReplyChips meta={meta} />}
    </>
  );
}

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
  /**
   * The run panel's view of this thread (UX-4), derived from the same run events. Called when a
   * step changes, never for streamed text.
   */
  onRunSnapshot?: ((snapshot: RunPanelSnapshot) => void) | undefined;
}

/**
 * P1-F1b: one thread with live streamed replies. The prompt goes out on thread.send and the
 * reply streams in on run.event. Only the start and end of a reply are announced (status
 * line), never each delta, so screen readers are not flooded.
 */
export function ChatView({ bridge, threadId, title, onThreadCreated, onActivity, onNewChat, onRunSnapshot }: ChatViewProps) {
  const t = useT();
  const headingId = useId();
  const [state, dispatch] = useReducer(chatReducer, threadId, initialChat);
  const [draft, setDraft] = useState('');
  const [loadedTitle, setLoadedTitle] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  // The log follows the newest reply while the person is at its end, and stays put once they
  // scroll up to read. One scrollHeight read per commit, so at most once per frame (P1.5-F1).
  const logRef = useRef<HTMLUListElement>(null);
  const pinned = useRef(true);
  // The thread events belong to. Updated before paint so a run started from a new thread
  // is never filtered out by a stale id.
  const threadRef = useRef(state.threadId);
  useLayoutEffect(() => {
    threadRef.current = state.threadId;
  }, [state.threadId]);

  const live = Boolean(bridge?.onRunEvent);

  // P1.5-F1: deltas wait outside React state and are committed at most once per animation
  // frame. Any other event (tool call, approval, end of run) commits the waiting deltas and
  // itself at once, so order holds and nothing but text is held back.
  useEffect(() => {
    if (!bridge?.onRunEvent) return;
    // The commit time stamps the end of a run for the reply time chip (UX-3).
    const batch = createFrameBatch<RunEvent>((events) => dispatch({ type: 'events', events, at: performance.now() }));
    const off = bridge.onRunEvent((payload) => {
      const read = readRunEvent(payload);
      if (!read || read.threadId !== threadRef.current) return;
      batch.push(read.event);
      if (read.event.type !== 'text_delta') batch.flush();
    });
    return () => {
      off();
      batch.dispose();
    };
  }, [bridge]);

  // A generated title for this thread (thread.updated) replaces the header at once.
  useEffect(() => {
    if (!bridge) return;
    return onThreadUpdated(bridge, (update) => {
      if (update.threadId === threadRef.current) setLoadedTitle(update.title);
    });
  }, [bridge]);

  // Speed telemetry (P1.5-B5): once a run's first text is on screen, tell main after the paint.
  // Once per run; a run with no text is never reported.
  const reported = useRef(new Set<string>());
  const textRunId = state.textRunId;
  useEffect(() => {
    if (!bridge || !textRunId || reported.current.has(textRunId)) return;
    reported.current.add(textRunId);
    afterNextPaint(() => void reportPaint(bridge, textRunId));
  }, [bridge, textRunId]);

  // A thread this view created already holds everything said in it; loading it again would
  // race the reply that is streaming in.
  const createdHere = useRef<string | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);

  useEffect(() => {
    if (!bridge || !threadId || threadId === createdHere.current) return;
    let current = true;
    // P1-F2c: the thread's pending approvals come with it, so a waiting card is back after a
    // thread switch or reload and its run can still be denied or approved from here.
    void Promise.all([getThread(bridge, threadId), listPendingApprovals(bridge, threadId)]).then(([r, pending]) => {
      if (!current) return;
      if (r.ok) {
        setLoadedTitle(r.thread.title);
        dispatch({ type: 'loaded', messages: r.thread.messages, pending });
      } else {
        dispatch({ type: 'loadFailed' });
      }
    });
    return () => {
      current = false;
    };
  }, [bridge, threadId, attempt]);

  useLayoutEffect(() => {
    const log = logRef.current;
    if (log && pinned.current) log.scrollTop = log.scrollHeight;
  }, [state.messages, state.run, state.approvals]);

  const onLogScroll = () => {
    const log = logRef.current;
    if (log) pinned.current = log.scrollHeight - log.scrollTop - log.clientHeight < 48;
  };

  // UX-4: hand the run panel this thread's steps. activityView gives the same object back until a
  // step or an approval changes, so text deltas publish nothing.
  const panelView = activityView(state);
  const hasHistory = state.messages.length > 0;
  const panelThread = state.threadId;
  useLayoutEffect(() => {
    onRunSnapshot?.({ threadId: panelThread, view: panelView, hasHistory });
  }, [onRunSnapshot, panelThread, panelView, hasHistory]);

  const notify = useEffectEvent(() => onActivity?.());
  const finished =
    state.notice === 'done' || state.notice === 'cancelled' || state.notice === 'budget' || state.runError !== null;
  useEffect(() => {
    if (finished) notify();
  }, [finished]);

  const running = state.run !== null;

  // P1.5-B4: start the thread's engine before the person sends: once the opened thread has
  // loaded, and again shortly after they type. Never while a turn of this thread is running.
  const warmable = bridge && state.load === 'ready' && !running ? state.threadId : null;
  const warmableRef = useRef(warmable);
  useLayoutEffect(() => {
    warmableRef.current = warmable;
  }, [warmable]);
  const openedId = state.load === 'ready' && threadId === state.threadId ? threadId : null;
  const openedWarm = useRef(false);
  useEffect(() => {
    if (!bridge || !openedId || openedWarm.current || openedId !== warmableRef.current) return;
    openedWarm.current = true;
    prewarmerFor(bridge)(openedId);
  }, [bridge, openedId]);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (typingTimer.current) clearTimeout(typingTimer.current);
    },
    [],
  );
  const warmOnTyping = () => {
    if (!bridge || !warmableRef.current) return;
    if (typingTimer.current) clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => {
      typingTimer.current = null;
      const id = warmableRef.current;
      if (id) prewarmerFor(bridge)(id);
    }, PREWARM_TYPING_DEBOUNCE_MS);
  };

  const canSend = live && !running && state.load === 'ready' && draft.trim() !== '';

  const submit = useCallback(async () => {
    if (!bridge || !canSend) return;
    const text = draft;
    const localId = `local-${crypto.randomUUID()}`;
    setDraft('');
    dispatch({ type: 'submit', localId, text, at: performance.now() });
    pinned.current = true;
    // A click on Send would leave focus on the button; the next prompt starts in the box.
    boxRef.current?.focus();
    const giveBack = (code: string, budget?: { capUsd: number; spentUsd: number }) => {
      dispatch({ type: 'sendFailed', localId, code, ...(budget && { budget }) });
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
    if (!sent.ok) giveBack(sent.code, sent.budget);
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

  const decide = useCallback(
    async (approvalId: string, decision: ApprovalDecision) => {
      if (!bridge) return;
      dispatch({ type: 'deciding', approvalId });
      const r = await decideApproval(bridge, { approvalId, decision });
      if (r.ok) {
        dispatch({ type: 'decided', approvalId, outcome: r.outcome });
        boxRef.current?.focus();
      } else {
        dispatch({ type: 'decideFailed', approvalId, code: r.code });
      }
    },
    [bridge],
  );

  const pickStarter = (text: string) => {
    setDraft(text);
    const box = boxRef.current;
    if (!box) return;
    box.focus();
    // Caret at the end, ready to add to the starter or send it.
    requestAnimationFrame(() => box.setSelectionRange(text.length, text.length));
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
  const phase = runPhase(state);
  const status =
    state.load === 'loading'
      ? t('chatLoading')
      : phase
        ? phase.kind === 'tool'
          ? fillTemplate(t('runTool'), { tool: phase.name })
          : t(PHASE_COPY[phase.kind])
        : state.notice
          ? t(NOTICE_COPY[state.notice])
          : '';
  const alert = state.approvals.some((a) => a.status === 'pending' && a.failures > 0)
    ? t('approvalSendFailed')
    : state.sendError === 'BUSY'
      ? t('chatBusy')
      : state.sendError && !state.budget
        ? t('chatSendFailed')
        : null;
  const boxId = `${headingId}-box`;

  const approvalRow = (a: ApprovalEntry) => {
    const decision = a.status === 'approved' || a.status === 'denied' || a.status === 'expired' ? a.status : null;
    return (
      <li key={`approval-${a.approvalId}`} className="chat-row chat-row--approval">
        <ApprovalCard
          // A failed decision remounts the card: buttons live again. Focus goes back to Deny only
          // if the person has not moved on (#35 MINOR); a card shown again never takes it.
          key={a.failures}
          focus={a.failures === 0 && !a.restored ? 'take' : 'ifIdle'}
          tool={a.tool}
          command={a.summary}
          risk={riskClassFor(a.tool)}
          decision={decision}
          busy={a.status === 'sending'}
          onApprove={() => void decide(a.approvalId, 'approve')}
          onDeny={() => void decide(a.approvalId, 'deny')}
        />
      </li>
    );
  };
  // Each card sits right after the reply of the run that asked; the reply id is its runId. A run
  // that left no reply (yet) puts it right after the prompt that started it (#35 MINOR), so it
  // never drops below later turns. One flat list of rows, so a card moving from the live reply
  // to the stored one keeps its state.
  const shown = new Set<string>();
  const rows: ReactNode[] = [];
  const stepsLabel = t('toolsLabel');
  const replied = new Set(state.messages.filter((m) => m.role === 'assistant').map((m) => m.id));
  const streamingRun = state.run && (state.run.text || state.run.tools.length > 0) ? state.run.runId : null;
  for (const m of state.messages) {
    rows.push(
      <li key={m.id} className={`chat-row chat-row--${m.role}`}>
        {(m.text || m.role === 'user') && <Message role={m.role} text={m.text} />}
        {m.role === 'assistant' && (
          <ReplyExtras tools={m.tools} meta={m.meta} approvals={state.approvals} label={stepsLabel} />
        )}
      </li>,
    );
    for (const a of state.approvals) {
      const anchored =
        m.role === 'assistant'
          ? a.runId === m.id
          : a.promptId === m.id && !replied.has(a.runId) && a.runId !== streamingRun;
      if (!anchored || shown.has(a.approvalId)) continue;
      shown.add(a.approvalId);
      rows.push(approvalRow(a));
    }
  }
  if (state.run && (state.run.text || state.run.tools.length > 0)) {
    rows.push(
      <li key="streaming" className="chat-row chat-row--assistant">
        {state.run.text && <Message role="assistant" text={state.run.text} streaming />}
        <ReplyExtras tools={state.run.tools} meta={undefined} approvals={state.approvals} label={stepsLabel} />
      </li>,
    );
  }
  for (const a of state.approvals) if (!shown.has(a.approvalId)) rows.push(approvalRow(a));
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
        <SuhailNote
          action={
            <button type="button" className="btn btn-ghost" onClick={retry}>
              {t('retry')}
            </button>
          }
        >
          <p className="suhail-note-text">{t('chatLoadError')}</p>
        </SuhailNote>
      )}

      {state.load === 'loading' && <Skeleton variant="thread" />}

      {state.load === 'ready' && rows.length === 0 && <ChatEmpty onPick={pickStarter} />}

      {rows.length > 0 && (
        <ul ref={logRef} className="chat-log" aria-label={t('chatMessages')} onScroll={onLogScroll}>
          {rows}
        </ul>
      )}

      <div className="run-line" data-phase={phase?.kind ?? state.notice ?? undefined}>
        {(phase || state.load === 'loading') && (
          <Suhail state={phase?.kind === 'waiting' ? 'idle' : 'thinking'} scale={2} className="run-line-star" />
        )}
        <p role="status" className="run-line-text chat-notice">
          {status}
        </p>
      </div>

      {state.runError && (
        <SuhailNote>
          <p className="suhail-note-text">{t(RUN_ERROR_COPY[state.runError])}</p>
          {state.runErrorKept && <p className="suhail-note-aside">{t('runErrKept')}</p>}
        </SuhailNote>
      )}

      {state.budget && (
        // P2-B5: the bot's daily budget, said calmly: what happened, when it resets, how to raise it.
        <SuhailNote tone="notice">
          <p className="suhail-note-text">
            {fillTemplate(t(state.budget.when === 'before' ? 'budgetReachedBefore' : 'budgetReachedDuring'), {
              cap: formatUsd(state.budget.capUsd),
            })}
          </p>
        </SuhailNote>
      )}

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
          onChange={(e) => {
            setDraft(e.target.value);
            warmOnTyping();
          }}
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
