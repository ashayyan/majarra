import { useImperativeHandle, useState, type ReactNode, type Ref } from 'react';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { Message } from '../messages/Message';
import { SpeakerTag, type Speaker } from '../rooms/RoomSky';
import type { ApprovalEntry, ChatMessage, ChatState, ReplyMeta, ToolEntry } from './chatState';
import { LoadedClarify, LoadedTodo, type ClarifyState } from './ChatCards';
import { isClarifyTool } from './clarify';
import { LiveSpeed } from './LiveSpeed';
import { ReplyChips } from './ReplyChips';
import { isTodoTool, readTodos } from './todos';
import type { ToolDetails } from './toolDetails';
import { ToolRow, type ToolStatus } from './ToolRow';
import { useVirtualLog } from './useVirtualLog';

/** P8-F2: a line the app writes in the chat, e.g. after /model. Shown here only, never sent. */
export interface ChatNote {
  id: string;
  threadId: string | null;
  /** The message it goes after. */
  after: string | null;
  text: string;
}

/** One row of the log: a message, an approval card, or the reply streaming in. */
export type LogRow =
  | { key: string; kind: 'message'; message: ChatMessage }
  /** P8-F2: a line the app writes in the chat, e.g. after /model. Shown here only, never sent. */
  | { key: string; kind: 'note'; text: string }
  | { key: string; kind: 'approval'; approval: ApprovalEntry }
  | { key: 'streaming'; kind: 'streaming' };

/** A tool's status in words: its approval card, when it has one, says more than the run does. */
function toolStatus(tool: ToolEntry, approvals: readonly ApprovalEntry[]): ToolStatus {
  if (tool.denied) return 'denied';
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

/**
 * Tool rows and chips under a reply; kept out of the message article so streaming markup holds.
 * P8-F2: TodoWrite-style calls become one checklist card that changes in place, and questions with
 * choices (AskUserQuestion) a clarify card; what cannot be read stays a plain tool row.
 */
function ReplyExtras({ tools, meta, approvals, label, details, clarify, onAnswer }: ReplyExtrasProps) {
  const all = tools ?? [];
  const todo = latestTodo(all);
  const todos = todo ? all.filter((t) => isTodoTool(t.name)) : [];
  const asks = all.filter((t) => isClarifyTool(t.name));
  const rest = all.filter((t) => !(todo && isTodoTool(t.name)) && !isClarifyTool(t.name));
  const row = (tool: ToolEntry) => (
    <li key={tool.toolCallId}>
      <ToolRow
        name={tool.name}
        input={tool.input}
        status={toolStatus(tool, approvals)}
        target={tool.target}
        storedId={tool.storedId}
        details={details}
        detailKey={tool.toolCallId}
      />
    </li>
  );
  const list = (items: readonly ToolEntry[]) => (
    <ul className="tool-list" aria-label={label}>
      {items.map(row)}
    </ul>
  );
  return (
    <>
      {todo && <LoadedTodo tool={todo} details={details} fallback={() => list(todos)} />}
      {rest.length > 0 && list(rest)}
      {asks.map((ask) => (
        <LoadedClarify key={ask.toolCallId} tool={ask} details={details} state={clarify} onAnswer={onAnswer} fallback={() => list([ask])} />
      ))}
      {meta && <ReplyChips meta={meta} />}
    </>
  );
}

/**
 * Each card sits right after the reply of the run that asked; the reply id is its runId. A run that
 * left no reply (yet) puts it right after the prompt that started it (#35 MINOR), so it never drops
 * below later turns. One flat list of rows, so a card moving from the live reply to the stored one
 * keeps its state. Plain data: only the rows in the window become elements.
 */
export function logRows(state: ChatState, notes: readonly ChatNote[]): LogRow[] {
  const shown = new Set<string>();
  const rows: LogRow[] = [];
  const replied = new Set(state.messages.filter((m) => m.role === 'assistant').map((m) => m.id));
  const streamingRun = state.run && (state.run.text || state.run.tools.length > 0) ? state.run.runId : null;
  const approvalsByRun = new Map<string, ApprovalEntry[]>();
  for (const a of state.approvals) approvalsByRun.set(a.runId, [...(approvalsByRun.get(a.runId) ?? []), a]);
  const byPrompt = new Map<string, ApprovalEntry[]>();
  for (const a of state.approvals) {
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
  for (const m of state.messages) {
    rows.push({ key: m.id, kind: 'message', message: m });
    const candidates = m.role === 'assistant' ? approvalsByRun.get(m.id) : byPrompt.get(m.id);
    for (const a of candidates ?? []) {
      const anchored = m.role === 'assistant' || (!replied.has(a.runId) && a.runId !== streamingRun);
      if (!anchored || shown.has(a.approvalId)) continue;
      shown.add(a.approvalId);
      rows.push({ key: `approval-${a.approvalId}`, kind: 'approval', approval: a });
    }
    notesAfter(m.id);
  }
  if (state.run && (state.run.text || state.run.tools.length > 0)) {
    rows.push({ key: 'streaming', kind: 'streaming' });
  }
  // P7-B1: notes handed to the live run, under its reply as it streams.
  for (const n of state.run?.notes ?? []) rows.push({ key: n.id, kind: 'message', message: n });
  notesAfter(null);
  for (const a of state.approvals) {
    if (!shown.has(a.approvalId)) rows.push({ key: `approval-${a.approvalId}`, kind: 'approval', approval: a });
  }
  return rows;
}

export interface ChatLogProps {
  ref: Ref<{ toEnd: () => void }>;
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
  onOlder: (retry?: boolean) => void;
  /** The person jumped to the latest words. */
  onJump: () => void;
}

/** Everything said in a chat, oldest first. Only the rows in the window are built (P1.5-F2). */
export function ChatLog({ ref, state, rows, room, speakerOf, details, editableId, onEdit, clarifyStateOf, onAnswer, approval, onOlder, onJump }: ChatLogProps) {
  const t = useT();
  // The row holding focus stays mounted when it scrolls out of the window.
  const [focusKey, setFocusKey] = useState<string | null>(null);
  // Cards still waiting on the person stay mounted, so one takes focus once and keeps its state.
  const keep = state.approvals
    .filter((a) => a.status === 'pending' || a.status === 'sending')
    .map((a) => `approval-${a.approvalId}`);
  if (focusKey) keep.push(focusKey);
  const {
    attach: attachLog,
    plan: logPlan,
    measure: measureRow,
    onScroll: onLogScroll,
    pinned: logPinned,
    toEnd: logToEnd,
  } = useVirtualLog({ keys: rows.map((r) => r.key), keep, onNearStart: onOlder });
  useImperativeHandle(ref, () => ({ toEnd: logToEnd }), [logToEnd]);
  if (rows.length === 0) return null;

  const stepsLabel = t('toolsLabel');
  // P1.5-F2: only the rows the window plans are built; the rest are spacers.
  const renderRow = (row: LogRow, index: number) => {
    const className =
      row.kind === 'message'
        ? `chat-row chat-row--${row.message.role}`
        : row.kind === 'approval'
          ? 'chat-row chat-row--approval'
          : row.kind === 'note'
            ? 'chat-row chat-row--note'
            : 'chat-row chat-row--assistant';
    let body: ReactNode;
    if (row.kind === 'note') {
      body = <p className="chat-note-line">{row.text}</p>;
    } else if (row.kind === 'message') {
      const m = row.message;
      const editId = editableId(m);
      body = (
        <>
          {room && m.role === 'assistant' && <SpeakerTag speaker={speakerOf(m.botId)} />}
          {m.steering && <p className="muted small chat-steer-label">{t('chatSteerNote')}</p>}
          {(m.text || m.role === 'user') && <Message role={m.role} text={m.text} />}
          {editId !== undefined && (
            <button type="button" className="btn chat-edit" aria-label={t('chatEditOne')} onClick={() => onEdit(m, editId)}>
              {t('chatEdit')}
            </button>
          )}
          {m.role === 'assistant' && (
            <ReplyExtras
              tools={m.tools}
              meta={m.meta}
              approvals={state.approvals}
              label={stepsLabel}
              details={details}
              clarify={clarifyStateOf(m.id)}
              onAnswer={onAnswer}
            />
          )}
        </>
      );
    } else if (row.kind === 'approval') {
      body = approval(row.approval);
    } else {
      const run = state.run;
      body = run && (
        <>
          {room && <SpeakerTag speaker={speakerOf(run.botId)} live />}
          {run.text && <Message role="assistant" text={run.text} streaming />}
          {run.text && <LiveSpeed text={run.text} firstTextAt={run.firstTextAt} />}
          <ReplyExtras
            tools={run.tools}
            meta={undefined}
            approvals={state.approvals}
            label={stepsLabel}
            details={details}
            clarify="waiting"
            onAnswer={onAnswer}
          />
        </>
      );
    }
    return (
      <li
        key={row.key}
        ref={measureRow}
        data-vkey={row.key}
        className={className}
        aria-posinset={index + 1}
        aria-setsize={rows.length}
      >
        {body}
      </li>
    );
  };

  return (
    <div className="chat-log-wrap">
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
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocusKey(null);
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
          <p className="chat-older-text">{t(state.history.failed ? 'chatOlderFailed' : 'chatOlderLoading')}</p>
          {state.history.failed && (
            <button type="button" className="btn" onClick={() => onOlder(true)}>
              {t('retry')}
            </button>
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
