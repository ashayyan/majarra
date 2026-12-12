/**
 * P8-F2 todo card: the checklist a run keeps with a TodoWrite-style tool. Claude Code's TodoWrite
 * sends `{ todos: [{ content, status, activeForm }] }`; Codex's plan updates arrive as
 * `update_plan` with `{ explanation?, plan: [{ step, status }] }` (core codex-engine). Every list
 * replaces the one before, so a reply shows only its latest list. Engine text: data, never markup.
 */
export type TodoStatus = 'pending' | 'in_progress' | 'done';

export interface TodoItem {
  readonly text: string;
  readonly status: TodoStatus;
}

export interface TodoList {
  readonly items: readonly TodoItem[];
  /** Codex's note on why the plan changed, when it sent one. */
  readonly note?: string;
}

/** Tool names whose calls carry the run's whole checklist. */
const TODO_TOOLS: ReadonlySet<string> = new Set(['TodoWrite', 'update_plan']);

export const TODO_ITEMS_MAX = 50;
const TODO_TEXT_MAX = 300;

export function isTodoTool(name: string): boolean {
  return TODO_TOOLS.has(name);
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Claude Code's in_progress and completed; Codex's inProgress and completed. */
function statusOf(v: unknown): TodoStatus | null {
  switch (v) {
    case 'pending':
      return 'pending';
    case 'in_progress':
    case 'inProgress':
      return 'in_progress';
    case 'completed':
    case 'done':
      return 'done';
    default:
      return null;
  }
}

const clip = (text: string): string => {
  const one = text.trim().replace(/\s+/g, ' ');
  return one.length > TODO_TEXT_MAX ? `${one.slice(0, TODO_TEXT_MAX - 1)}…` : one;
};

/** The checklist in a todo tool's input, or null when it holds none we can read. */
export function readTodos(name: string, input: unknown): TodoList | null {
  if (!isTodoTool(name) || !isRecord(input)) return null;
  const raw = name === 'TodoWrite' ? input.todos : input.plan;
  if (!Array.isArray(raw)) return null;
  const items: TodoItem[] = [];
  for (const entry of raw.slice(0, TODO_ITEMS_MAX)) {
    if (!isRecord(entry)) continue;
    const text = name === 'TodoWrite' ? entry.content : entry.step;
    const status = statusOf(entry.status);
    if (typeof text !== 'string' || text.trim() === '' || status === null) continue;
    items.push({ text: clip(text), status });
  }
  if (items.length === 0) return null;
  const note = name === 'update_plan' && typeof input.explanation === 'string' && input.explanation.trim() !== '' ? clip(input.explanation) : undefined;
  return note === undefined ? { items } : { items, note };
}

/** How far the list has come: items done out of all. */
export function todoProgress(list: TodoList): { done: number; total: number } {
  return { done: list.items.filter((i) => i.status === 'done').length, total: list.items.length };
}
