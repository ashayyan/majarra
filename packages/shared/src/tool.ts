import { z } from 'zod';

/**
 * History pages and tool details (P1.5-F2). The chat view asks thread.get for one bounded page
 * of messages at a time, newest first, and a stored tool row carries only its name, a short
 * target and its status: the full input is fetched with tool.get when the row is opened.
 */

/** Most messages one thread.get page may hold. */
export const THREAD_PAGE_MAX = 200;

/** A collapsed tool row's target: one line, at most this many characters. */
export const TOOL_TARGET_MAX = 60;

/** A tool's input as tool.get hands it over: pretty JSON, cut at this many characters (plus …). */
export const TOOL_INPUT_TEXT_MAX = 8_000;

/** Where a stored tool call stands (tool_run.status). */
export const TOOL_RUN_STATUSES = ['pending', 'approved', 'denied', 'done', 'error'] as const;
export type ToolRunStatus = (typeof TOOL_RUN_STATUSES)[number];

/** Input fields that name what a tool acts on, most telling first. */
const TARGET_FIELDS = ['command', 'file_path', 'notebook_path', 'pattern', 'query', 'url', 'path', 'description'];

function oneLine(text: string): string {
  const line = text.trim().split(/\r?\n/)[0] ?? '';
  return line.length > TOOL_TARGET_MAX ? `${line.slice(0, TOOL_TARGET_MAX - 1)}…` : line;
}

/** The short target shown on a collapsed tool row, or null when the input names none. */
export function toolTarget(input: unknown): string | null {
  if (typeof input === 'string') return input.trim() ? oneLine(input) : null;
  if (typeof input !== 'object' || input === null) return null;
  const record = input as Record<string, unknown>;
  for (const field of TARGET_FIELDS) {
    const value = record[field];
    if (typeof value === 'string' && value.trim()) return oneLine(value);
  }
  return null;
}

/** The full input for an opened tool row: pretty JSON (or the text as is), capped. */
export function toolInputText(input: unknown): string {
  if (input === undefined) return '';
  let text: string;
  try {
    text = typeof input === 'string' ? input : (JSON.stringify(input, null, 2) ?? '');
  } catch {
    text = '';
  }
  return text.length > TOOL_INPUT_TEXT_MAX ? `${text.slice(0, TOOL_INPUT_TEXT_MAX)}…` : text;
}

/** The Never rule that stopped a step; null when the step was stopped before rules were named with it. */
export const neverStopSchema = z.strictObject({ ruleId: z.uuid().nullable() });
export type NeverStop = z.output<typeof neverStopSchema>;

/** A stored tool call as a history page lists it under its reply: never the full input. */
export const toolSummarySchema = z.strictObject({
  id: z.string().min(1).max(128),
  name: z.string().max(200),
  target: z.string().max(TOOL_TARGET_MAX).nullable(),
  status: z.enum(TOOL_RUN_STATUSES),
  never: neverStopSchema.optional(),
  /** Its run is at work now, and the step is not over: the run and the id its events and its question name it by. */
  live: z.strictObject({ runId: z.string().min(1).max(128), toolCallId: z.string().min(1).max(256) }).optional(),
  /** Denied because nobody answered: the time was over, or the run ended first. */
  unanswered: z.literal(true).optional(),
});
export type ToolSummary = z.output<typeof toolSummarySchema>;

/** What tool.get answers for one stored tool call. */
export const toolDetailSchema = z.strictObject({
  id: z.string().min(1).max(128),
  name: z.string().max(200),
  status: z.enum(TOOL_RUN_STATUSES),
  input: z.string().max(TOOL_INPUT_TEXT_MAX + 1),
});
export type ToolDetail = z.output<typeof toolDetailSchema>;
