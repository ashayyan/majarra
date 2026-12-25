import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react';
import { useT } from '../i18n';
import { fillTemplate } from '../galaxy/model';
import { LineIcon } from '../icons/LineIcon';
import { Message } from '../messages/Message';
import { useMessageTools } from '../messages/messageTools';
import { SpeakerTag, type Speaker } from '../rooms/RoomSky';
import { isStep, type ApprovalEntry, type ChatMessage, type ChatState, type ReplyMeta, type ToolEntry } from './chatState';
import { LoadedClarify, LoadedTodo, type ClarifyState } from './ChatCards';
import { isClarifyTool } from './clarify';
import { LiveSpeed } from './LiveSpeed';
import { MessageActions } from './MessageActions';
import { CHAT_READY } from './ready';
import { WhyMark } from './WhyMark';
import { FallbackNote } from './ReplyChips';
import { Steps } from './Steps';
import { stepsShown } from './stepsShown';
import { isTodoTool, readTodos } from './todos';
import type { ToolDetails } from './toolDetails';
import { BotBrief, SentAlong } from './BotBrief';
import { botTurn, ownWords, replyText, type BotTurn } from './chatText';
import type { GoalEnd } from './useGoalEnd';
import { useLocalStore } from '../shell/localStore';
import { LoadError } from '../states/Blocks';
import { useVirtualLog } from './useVirtualLog';

/** P8-F2: a line the app writes in the chat, e.g. after /model. Shown here only, never sent. */
export interface ChatNote {
  id: string;
  threadId: string | null;
  /** The message it goes after. */
  after: string | null;
  text: string;
}

/** One row of the log: a message, a settled approval, what a goal made, or the reply streaming in. */
export type LogRow =
  | { key: string; kind: 'message'; message: ChatMessage }
  /** P8-F2: a line the app writes in the chat, e.g. after /model. Shown here only, never sent. */
  | { key: string; kind: 'note'; text: string }
  | { key: string; kind: 'approval'; approval: ApprovalEntry }
  /** A turn on one step of the goal. */
  | { key: string; kind: 'step'; n: string; total: string; title: string }
  /** What Majarra, a team or another bot wrote for the bot: one line, with all of it folded away. */
  | { key: string; kind: 'brief'; turn: BotTurn | null; text: string }
  /** The end of the chat's goal, with what it made. */
  | { key: string; kind: 'goal' }
  | { key: 'streaming'; kind: 'streaming' };

interface ReplyCardsProps {
  tools: readonly ToolEntry[] | undefined;
  runId: string | null;
  approvals: readonly ApprovalEntry[];
  details: ToolDetails | undefined;
  /** P8-F2: where this reply's clarify cards stand, and how an answer goes out. */
  clarify: ClarifyState;
  onAnswer: (text: string) => void;
}

/**
 * P8-F2: the todo call whose list the card shows: a live reply's latest readable list, or a stored
 * reply's latest call (its input is fetched to draw the card). Null: show the calls as rows.
 */
function latestTodo(tools: readonly ToolEntry[]): ToolEntry | null {
  for (let i = tools.length - 1; i >= 0; i--) {
    const tool = tools[i] as ToolEntry;
    if (!isTodoTool(tool.name)) continue;
    if (tool.storedId !== undefined || readTodos(tool.name, tool.input) !== null) return tool;
  }
  return null;
}

/** The steps that are only steps: a list or a question the reply shows as a card is not counted twice. */
function plainSteps(all: readonly ToolEntry[]): readonly ToolEntry[] {
  const todo = latestTodo(all) !== null;
  return all.filter((t) => !(todo && isTodoTool(t.name)) && !isClarifyTool(t.name));
}

/**
 * Cards under a reply; kept out of the message article so streaming markup holds.
 * P8-F2: TodoWrite-style calls become one checklist card that changes in place, and questions with
 * choices (AskUserQuestion) a clarify card; what cannot be read stays a plain step.
 */
function ReplyCards({ tools, runId, approvals, details, clarify, onAnswer }: ReplyCardsProps) {
  const all = tools ?? [];
  const todo = latestTodo(all);
  const list = (items: readonly ToolEntry[]) => <Steps tools={items} runId={runId} approvals={approvals} details={details} />;
  return (
    <>
      {todo && <LoadedTodo tool={todo} details={details} fallback={() => list(all.filter((t) => isTodoTool(t.name)))} />}
      {all
        .filter((t) => isClarifyTool(t.name))
        .map((ask) => (
          <LoadedClarify key={ask.toolCallId} tool={ask} details={details} state={clarify} onAnswer={onAnswer} fallback={() => list([ask])} />
        ))}
    </>
  );
}

const waitsForPerson = (a: ApprovalEntry) => a.status === 'pending' || a.status === 'sending';

/**
 * Whether the reply shows the step a question was about: the step then says how it was answered, and
 * has its command in its details. A step shown as it came goes by its id, which only its own run
 * knows it by; a stored step has main's own id, so it goes by the name.
 */
function stepShown(state: ChatState, a: ApprovalEntry): boolean {
  const stored = (tools: readonly ToolEntry[] | undefined) => tools?.some((x) => x.storedId !== undefined && x.name === a.tool) ?? false;
  const has = (tools: readonly ToolEntry[] | undefined) => stored(tools) || (tools?.some((x) => x.toolCallId === a.toolCallId) ?? false);
  if (state.messages.some((m) => m.tools?.some((x) => isStep(x, a.runId, a.toolCallId)))) return true;
  if (state.run?.runId === a.runId) return has(state.run.tools);
  const reply = state.messages.find((m) => m.role === 'assistant' && m.id === a.runId);
  if (reply) return has(reply.tools);
  const from = state.messages.findIndex((m) => m.id === a.promptId) + 1;
  const next = state.messages.findIndex((m, i) => i >= from && m.role === 'user' && !m.steering);
  return from > 0 && state.messages.slice(from, next < 0 ? undefined : next).some((m) => stored(m.tools));
}

/**
 * An approval that still waits is docked to the message box, not here; a settled one is said by its
 * step, and stays as a record of its own only when no step does, or when it has more to say
 * (`recordOf`: its Always allow was not saved). Each sits right after the reply of the run that asked; the reply id is its runId. A run that
 * left no reply (yet) puts it right after the prompt that started it (#35 MINOR), so it never drops
 * below later turns. One flat list of rows, so a card moving from the live reply to the stored one
 * keeps its state. Plain data: only the rows in the window become elements.
 */
export function logRows(state: ChatState, notes: readonly ChatNote[], goalEnd: GoalEnd | null = null, recordOf: string | null = null): LogRow[] {
  const shown = new Set<string>();
  const rows: LogRow[] = [];
  const replied = new Set(state.messages.filter((m) => m.role === 'assistant').map((m) => m.id));
  const streamingRun = state.run && (state.run.text || state.run.tools.length > 0) ? state.run.runId : null;
  const approvals = state.approvals.filter((a) => !waitsForPerson(a) && (a.approvalId === recordOf || !stepShown(state, a)));
  const approvalsByRun = new Map<string, ApprovalEntry[]>();
  for (const a of approvals) approvalsByRun.set(a.runId, [...(approvalsByRun.get(a.runId) ?? []), a]);
  const byPrompt = new Map<string, ApprovalEntry[]>();
  for (const a of approvals) {
    if (a.promptId) byPrompt.set(a.promptId, [...(byPrompt.get(a.promptId) ?? []), a]);
  }
  // P8-F2: this chat's /model lines, each after the message that was last when it was picked.
  const chatNotes = notes.filter((n) => n.threadId === state.threadId);
  const placed = new Set<string>();
  const notesAfter = (id: string | null) => {
    for (const n of chatNotes) {
      if (placed.has(n.id) || (id !== null && n.after !== id)) continue;
      placed.add(n.id);
      rows.push({ key: `note-${n.id}`, kind: 'note', text: n.text });
    }
  };
  let lastGoal: string | null = null;
  for (const m of state.messages) {
    const turn = m.role === 'user' ? botTurn(m.text) : null;
    if (turn?.kind === 'step') {
      rows.push({ key: m.id, kind: 'step', n: turn.n, total: turn.total, title: turn.title });
    } else if (turn?.kind === 'plan') {
      // A plan asked for again is the same goal: said once.
      if (turn.goal !== lastGoal) rows.push({ key: m.id, kind: 'message', message: { ...m, text: turn.goal, byMain: true } });
      lastGoal = turn.goal;
    } else if (turn || m.fromBot) {
      rows.push({ key: m.id, kind: 'brief', turn, text: m.text });
    } else {
      const text = m.role === 'assistant' ? replyText(m.text) : m.text;
      // A reply that was only its note to Majarra has nothing to say here; its steps still show.
      if (text !== '' || text === m.text || (m.tools?.length ?? 0) > 0) rows.push({ key: m.id, kind: 'message', message: text === m.text ? m : { ...m, text } });
    }
    const candidates = m.role === 'assistant' ? approvalsByRun.get(m.id) : byPrompt.get(m.id);
    for (const a of candidates ?? []) {
      const anchored = m.role === 'assistant' || (!replied.has(a.runId) && a.runId !== streamingRun);
      if (!anchored || shown.has(a.approvalId)) continue;
      shown.add(a.approvalId);
      rows.push({ key: `approval-${a.approvalId}`, kind: 'approval', approval: a });
    }
    notesAfter(m.id);
    if (goalEnd?.after === m.id) rows.push({ key: `goal-${goalEnd.jobId}`, kind: 'goal' });
  }
  if (state.run && (state.run.text || state.run.tools.length > 0)) {
    rows.push({ key: 'streaming', kind: 'streaming' });
  }
  // P7-B1: notes handed to the live run, under its reply as it streams.
  for (const n of state.run?.notes ?? []) rows.push({ key: n.id, kind: 'message', message: n });
  notesAfter(null);
  if (goalEnd?.after === null) rows.push({ key: `goal-${goalEnd.jobId}`, kind: 'goal' });
  for (const a of approvals) {
    if (!shown.has(a.approvalId)) rows.push({ key: `approval-${a.approvalId}`, kind: 'approval', approval: a });
  }
  return rows;
}

export interface ChatLogHandle {
  toEnd: () => void;
  /** Goes to a message, marks it for a moment and gives it the focus. */
  toRow: (messageId: string) => void;
}

export interface ChatLogProps {
  ref: Ref<ChatLogHandle>;
  state: ChatState;
  rows: readonly LogRow[];
  /** Whether replies say who spoke. */
  room: boolean;
  speakerOf: (botId: string | null | undefined) => Speaker | null;
  details: ToolDetails | undefined;
  /** The stored id a prompt can be edited from now; undefined: it cannot. */
  editableId: (m: ChatMessage) => string | undefined;
  onEdit: (m: ChatMessage, messageId: string) => void;
  clarifyStateOf: (replyId: string) => ClarifyState;
  onAnswer: (text: string) => void;
  approval: (a: ApprovalEntry) => ReactNode;
  /** What the chat's finished goal made. */
  result: ReactNode;
  /** Whether the person's own API key paid for a reply: only then does it say a price. */
  money: (m: ChatMessage) => boolean;
  /** What a reply took. */
  numbersOf: (m: ChatMessage) => ReplyMeta | undefined;
  onOlder: (retry?: boolean) => void;
  /** The person jumped to the latest words. */
  onJump: () => void;
}

/** Everything said in a chat, oldest first. Only the rows in the window are built (P1.5-F2). */
export function ChatLog({ ref, state, rows, room, speakerOf, details, editableId, onEdit, clarifyStateOf, onAnswer, approval, result, money, numbersOf, onOlder, onJump }: ChatLogProps) {
  const t = useT();
  const tools = useMessageTools();
  const full = useLocalStore(stepsShown) === 'full';
  // The row holding focus stays mounted when it scrolls out of the window.
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const keep: string[] = [];
  if (focusKey) keep.push(focusKey);
  const {
    attach: attachLog,
    plan: logPlan,
    measure: measureRow,
    onScroll: onLogScroll,
    pinned: logPinned,
    toEnd: logToEnd,
    toRow: logToRow,
  } = useVirtualLog({ keys: rows.map((r) => r.key), keep, onNearStart: onOlder });
  /** The message a search led to. */
  const [found, setFound] = useState<{ key: string } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useImperativeHandle(
    ref,
    () => ({
      toEnd: logToEnd,
      toRow: (key) => {
        logToRow(key);
        setFound({ key });
      },
    }),
    [logToEnd, logToRow],
  );
  useEffect(() => {
    if (found) root.current?.querySelector<HTMLElement>(`[data-vkey="${CSS.escape(found.key)}"]`)?.focus({ preventScroll: true });
  }, [found]);
  if (rows.length === 0) return null;

  // P1.5-F2: only the rows the window plans are built; the rest are spacers.
  const renderRow = (row: LogRow, index: number) => {
    const className =
      row.kind === 'message'
        ? `chat-row chat-row--${row.message.role}`
        : row.kind === 'approval' || row.kind === 'goal'
          ? 'chat-row chat-row--card'
          : row.kind === 'note'
            ? 'chat-row chat-row--note'
            : 'chat-row chat-row--assistant';
    let body: ReactNode;
    if (row.kind === 'note') {
      body = <p className="chat-note-line">{row.text}</p>;
    } else if (row.kind === 'brief') {
      body = <BotBrief turn={row.turn} text={row.text} />;
    } else if (row.kind === 'step') {
      body = (
        <p className="chat-step-line" dir="auto">
          <LineIcon name="goal" size={16} />
          <span>{fillTemplate(t('goalStepLine'), { n: row.n, total: row.total, title: row.title })}</span>
        </p>
      );
    } else if (row.kind === 'message') {
      const m = row.message;
      const editId = m.byMain ? undefined : editableId(m);
      const steps = plainSteps(m.tools ?? []);
      const meta = numbersOf(m);
      const { words, sent } = m.role === 'user' ? ownWords(m.text) : { words: m.text, sent: null };
      body = (
        <>
          {room && m.role === 'assistant' && <SpeakerTag speaker={speakerOf(m.botId)} />}
          {m.steering && <p className="muted small chat-steer-label">{t('chatSteerNote')}</p>}
          {steps.length > 0 && <Steps tools={steps} runId={m.id} approvals={state.approvals} details={details} ms={meta?.ms} />}
          {(m.text || m.role === 'user') && <Message role={m.role} text={words} />}
          {sent && <SentAlong from={sent.from} text={sent.text} />}
          {m.role === 'assistant' && (
            <ReplyCards tools={m.tools} runId={m.id} approvals={state.approvals} details={details} clarify={clarifyStateOf(m.id)} onAnswer={onAnswer} />
          )}
          {m.role === 'assistant' && tools.below?.(m)}
          {meta && <FallbackNote meta={meta} />}
          {CHAT_READY && m.why && !meta?.answeredBy && <WhyMark why={m.why} />}
          <MessageActions text={words} meta={meta} money={money(m)} onEdit={editId === undefined ? undefined : () => onEdit(m, editId)}>
            {m.role === 'assistant' && tools.actions?.(m)}
          </MessageActions>
        </>
      );
    } else if (row.kind === 'approval') {
      body = approval(row.approval);
    } else if (row.kind === 'goal') {
      body = result;
    } else {
      const run = state.run;
      const steps = plainSteps(run?.tools ?? []);
      const said = replyText(run?.text ?? '');
      body = run && (
        <>
          {room && <SpeakerTag speaker={speakerOf(run.botId)} live />}
          {steps.length > 0 && <Steps tools={steps} runId={run.runId} approvals={state.approvals} details={details} />}
          {said && <Message role="assistant" text={said} streaming />}
          <ReplyCards tools={run.tools} runId={run.runId} approvals={state.approvals} details={details} clarify="waiting" onAnswer={onAnswer} />
          {full && run.text && <LiveSpeed text={run.text} firstTextAt={run.firstTextAt} />}
        </>
      );
    }
    return (
      <li
        key={row.key}
        ref={measureRow}
        data-vkey={row.key}
        className={className}
        {...(found?.key === row.key && { 'data-found': '', tabIndex: -1 })}
        aria-posinset={index + 1}
        aria-setsize={rows.length}
      >
        {body}
      </li>
    );
  };

  return (
    <div ref={root} className="chat-log-wrap">
      <ul
        ref={attachLog}
        className="chat-log"
        aria-label={t('chatMessages')}
        onScroll={onLogScroll}
        onFocus={(e) => {
          const key = (e.target as HTMLElement).closest<HTMLElement>('[data-vkey]')?.dataset.vkey ?? null;
          if (key !== focusKey) setFocusKey(key);
        }}
        onBlur={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
          setFocusKey(null);
          setFound(null);
        }}
      >
        {logPlan.map((p) =>
          p.kind === 'gap' ? (
            <li key={p.key} className="chat-spacer" aria-hidden="true" style={{ blockSize: p.size }} />
          ) : (
            renderRow(rows[p.index] as LogRow, p.index)
          ),
        )}
      </ul>
      {(state.history.loading || state.history.failed) && (
        <div className="chat-older" aria-live="polite">
          {state.history.failed ? (
            <LoadError onRetry={() => onOlder(true)}>{t('chatOlderFailed')}</LoadError>
          ) : (
            <p className="chat-older-text">{t('chatOlderLoading')}</p>
          )}
        </div>
      )}
      {!logPinned && (
        <button
          type="button"
          className="btn chat-jump"
          onClick={() => {
            logToEnd();
            onJump();
          }}
        >
          <LineIcon name="chevron" className="chat-jump-icon" />
          {t('chatJumpLatest')}
        </button>
      )}
    </div>
  );
}
