import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { fillTemplate } from '../galaxy/model';
import { useLocale, useT, type MessageKey } from '../i18n';
import { clarifyAnswer, readClarify, togglePick, type ClarifyPicks, type ClarifyQuestion } from './clarify';
import { readTodos, todoProgress, todoTree, type TodoList, type TodoNode, type TodoStatus } from './todos';
import type { ToolDetails } from './toolDetails';
import type { ToolEntry } from './chatState';

/**
 * P8-F2: the todo and clarify cards a reply shows in place of their raw tool rows. Every text in
 * them is the engine's: shown as plain text in <bdi dir="auto">, like message text, never as markup.
 */

const LISTS: Record<'ar' | 'en', Intl.ListFormat> = {
  ar: new Intl.ListFormat('ar', { type: 'conjunction' }),
  en: new Intl.ListFormat('en', { type: 'conjunction' }),
};

export type Loaded<T> = { state: 'loading' } | { state: 'failed' } | { state: 'ready'; value: T };

/**
 * A tool call's input, read with `read`. A live call has it on hand; a stored one (P1.5-F2) is
 * fetched once with tool.get, through the view's details so a remount does not fetch again.
 */
export function useToolInput<T>(tool: ToolEntry, details: ToolDetails | undefined, read: (name: string, input: unknown) => T | null): Loaded<T> {
  const storedId = tool.storedId;
  // The fetched text, with the stored call it belongs to: a card keeps its place as the call it shows changes.
  const [fetched, setFetched] = useState<{ id: string; text: string | null } | null>(null);
  const have = storedId && details ? details.read(storedId) : undefined;
  const text = storedId === undefined ? undefined : have !== undefined ? have : fetched?.id === storedId ? fetched.text : undefined;
  useEffect(() => {
    if (!storedId || !details || text !== undefined) return;
    let current = true;
    void details.load(storedId).then((got) => {
      if (current) setFetched({ id: storedId, text: got });
    });
    return () => {
      current = false;
    };
  }, [storedId, details, text]);
  if (!storedId) {
    const value = read(tool.name, tool.input);
    return value === null ? { state: 'failed' } : { state: 'ready', value };
  }
  if (!details || text === null) return { state: 'failed' };
  if (text === undefined) return { state: 'loading' };
  let input: unknown;
  try {
    input = JSON.parse(text) as unknown;
  } catch {
    return { state: 'failed' };
  }
  const value = read(tool.name, input);
  return value === null ? { state: 'failed' } : { state: 'ready', value };
}

const TODO_STATUS: Record<TodoStatus, MessageKey> = {
  pending: 'todoPending',
  in_progress: 'todoInProgress',
  done: 'todoDone',
};

/** The run's latest checklist, one card that changes in place as the run updates it. */
/** Agents (2026-12-19): one level of the checklist; a task's subtasks sit in a list inside it. */
function TodoBranch({ nodes, of }: { nodes: readonly TodoNode[]; of?: string }) {
  const t = useT();
  return (
    <ul className={of === undefined ? 'todo-list' : 'todo-list todo-sublist'} aria-label={of === undefined ? undefined : fillTemplate(t('agentsSubtasksLabel'), { title: of })}>
      {nodes.map(({ item, children }, i) => (
        <li key={i} className="todo-item" data-status={item.status} data-level={item.level > 0 ? item.level : undefined}>
          <span className="todo-mark" aria-hidden="true" />
          <bdi className="todo-text" dir="auto">
            {item.text}
          </bdi>
          <span className={item.status === 'in_progress' ? 'todo-state' : 'sr-only'}>{t(TODO_STATUS[item.status])}</span>
          {children.length > 0 && <TodoBranch nodes={children} of={item.text} />}
        </li>
      ))}
    </ul>
  );
}

export function TodoCard({ list }: { list: TodoList }) {
  const t = useT();
  const headId = useId();
  const { done, total } = todoProgress(list);
  return (
    <section className="todo-card" aria-labelledby={headId}>
      <p className="todo-card-head">
        <span id={headId} className="todo-card-title">
          {t('todoCardTitle')}
        </span>
        <span className="todo-card-count">{fillTemplate(t('todoCardProgress'), { done: String(done), total: String(total) })}</span>
      </p>
      {list.note && (
        <p className="todo-card-note">
          <bdi dir="auto">{list.note}</bdi>
        </p>
      )}
      <TodoBranch nodes={todoTree(list.items)} />
    </section>
  );
}

/**
 * Where a clarify card stands. open: the run is over and the person has not answered yet.
 * waiting: the run is still going (or something else is being sent). answered: a later message
 * of theirs is in the chat.
 */
export type ClarifyState = 'open' | 'waiting' | 'answered';

/**
 * A question the run asked, with its choices as buttons and a box for the person's own words.
 * Nothing is sent until they press Send; the answer goes out as their next message.
 */
export function ClarifyCard({
  questions,
  state,
  onAnswer,
}: {
  questions: readonly ClarifyQuestion[];
  state: ClarifyState;
  onAnswer: (text: string) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const id = useId();
  const [picks, setPicks] = useState<ClarifyPicks>(() => questions.map(() => []));
  const [own, setOwn] = useState('');
  const open = state === 'open';
  const answer = clarifyAnswer(questions, picks, own, (labels) => LISTS[locale].format(labels));
  const canSend = open && answer !== '';
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (canSend) onAnswer(answer);
  };
  return (
    <form className="clarify-card" aria-labelledby={`${id}-h`} onSubmit={submit} data-state={state}>
      <h3 id={`${id}-h`} className="clarify-title">
        {t('clarifyTitle')}
      </h3>
      {questions.map((q, i) => (
        <fieldset key={i} className="clarify-question" disabled={!open}>
          <legend className="clarify-legend">
            {q.header && (
              <span className="clarify-header">
                <bdi dir="auto">{q.header}</bdi>
              </span>
            )}
            <bdi dir="auto">{q.question}</bdi>
          </legend>
          {q.options.length > 0 && (
            <div className="clarify-options">
              {q.options.map((o) => {
                const pressed = picks[i]?.includes(o.label) ?? false;
                return (
                  <button
                    key={o.label}
                    type="button"
                    className="clarify-option"
                    aria-pressed={pressed}
                    onClick={() => setPicks((now) => now.map((p, k) => (k === i ? togglePick(p, o.label, q.multiSelect) : p)))}
                  >
                    <bdi dir="auto" className="clarify-option-label">
                      {o.label}
                    </bdi>
                    {o.description && (
                      <bdi dir="auto" className="clarify-option-note">
                        {o.description}
                      </bdi>
                    )}
                  </button>
                );
              })}
            </div>
          )}
          {q.multiSelect && q.options.length > 0 && <p className="muted small">{t('clarifyPickAny')}</p>}
        </fieldset>
      ))}
      {open && (
        <>
          <label htmlFor={`${id}-own`} className="muted small">
            {t('clarifyOwnLabel')}
          </label>
          <textarea id={`${id}-own`} className="bot-input clarify-own" dir="auto" rows={2} value={own} onChange={(e) => setOwn(e.target.value)} />
          <div className="clarify-actions">
            <button type="submit" className="btn btn-primary" aria-disabled={!canSend}>
              {t('clarifySend')}
            </button>
          </div>
        </>
      )}
      <p className="muted small clarify-state" role="status">
        {state === 'answered' ? t('clarifyAnswered') : state === 'waiting' ? t('clarifyWaiting') : t('clarifyHint')}
      </p>
    </form>
  );
}

/** A stored or live todo call: the card once its list is read, else nothing (the caller shows the row). */
export function LoadedTodo({ tool, details, fallback }: { tool: ToolEntry; details: ToolDetails | undefined; fallback: () => ReactNode }) {
  const loaded = useToolInput(tool, details, readTodos);
  if (loaded.state === 'ready') return <TodoCard list={loaded.value} />;
  return loaded.state === 'failed' ? fallback() : null;
}

/** A stored or live AskUserQuestion call as its clarify card; unreadable ones stay a tool row. */
export function LoadedClarify({
  tool,
  details,
  state,
  onAnswer,
  fallback,
}: {
  tool: ToolEntry;
  details: ToolDetails | undefined;
  state: ClarifyState;
  onAnswer: (text: string) => void;
  fallback: () => ReactNode;
}) {
  const loaded = useToolInput(tool, details, readClarify);
  if (loaded.state === 'ready') return <ClarifyCard questions={loaded.value} state={state} onAnswer={onAnswer} />;
  return loaded.state === 'failed' ? fallback() : null;
}
