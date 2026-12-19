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
  /**
   * Agents (2026-12-19): 0 for a task, 1 for its subtask, 2 for a subtask's own. Read from the
   * item's numbering ("2.1 …") or its indent, never more than one deeper than the item before.
   */
  readonly level: number;
}

/** A task with its subtasks, as the card shows them. */
export interface TodoNode {
  readonly item: TodoItem;
  readonly children: readonly TodoNode[];
}

/** The deepest level a checklist shows. */
export const TODO_LEVEL_MAX = 2;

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

/** How deep an item's own words put it: "3.1 …" is one level down, two leading spaces too. */
function levelOf(raw: string): number {
  const numbered = /^\s*(\d+(?:\.\d+)*)(?:[.)]|\s)/.exec(raw);
  if (numbered?.[1]) return numbered[1].split('.').length - 1;
  const indent = /^( *)(?:[-*•↳]\s)?/.exec(raw)?.[1]?.length ?? 0;
  return Math.floor(indent / 2);
}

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
    // Never deeper than one below the item before, so every subtask has its task.
    const before = items.at(-1)?.level ?? -1;
    const level = Math.min(levelOf(text), before + 1, TODO_LEVEL_MAX);
    items.push({ text: clip(text), status, level });
  }
  if (items.length === 0) return null;
  const note = name === 'update_plan' && typeof input.explanation === 'string' && input.explanation.trim() !== '' ? clip(input.explanation) : undefined;
  return note === undefined ? { items } : { items, note };
}

/** How far the list has come: items done out of all. */
export function todoProgress(list: TodoList): { done: number; total: number } {
  return { done: list.items.filter((i) => i.status === 'done').length, total: list.items.length };
}

/** Agents (2026-12-19): the checklist as tasks with their subtasks, in order. */
export function todoTree(items: readonly TodoItem[]): TodoNode[] {
  const roots: { item: TodoItem; children: TodoNode[] }[] = [];
  const path: { item: TodoItem; children: TodoNode[] }[] = [];
  for (const item of items) {
    const node = { item, children: [] as TodoNode[] };
    path.length = Math.min(path.length, item.level);
    const parent = path.at(-1);
    if (parent && item.level > 0) parent.children.push(node);
    else roots.push(node);
    path.push(node);
  }
  return roots;
}
