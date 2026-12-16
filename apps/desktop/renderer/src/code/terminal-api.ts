import type { MajarraBridge } from '../bridge';

/**
 * P7-B6: the renderer's side of the coding chat's terminal (main's terminal.*). The window names
 * the chat and a size; main finds the folder (the chat's git copy) and the shell. Answers are read
 * field by field.
 */

export const TERMINAL_OPEN_PROBLEMS = ['no_worktree', 'unavailable', 'limit', 'failed'] as const;
export type TerminalProblem = (typeof TERMINAL_OPEN_PROBLEMS)[number];
/** Longest input one write carries; a longer paste goes in several writes. */
export const TERMINAL_INPUT_MAX = 8_000;

export interface TerminalRead {
  data: string;
  cursor: number;
  skipped: boolean;
  ended: boolean;
  exitCode: number | null;
  gone: boolean;
}

type Answer<T> = { ok: true; data: T } | { ok: false; code: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

async function ask(run: () => Promise<unknown>): Promise<Answer<Record<string, unknown>>> {
  let answer: unknown;
  try {
    answer = await run();
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(answer) || typeof answer.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!answer.ok) {
    const error = isRecord(answer.error) && typeof answer.error.code === 'string' ? answer.error.code : 'UNKNOWN';
    return { ok: false, code: error };
  }
  return isRecord(answer.data) ? { ok: true, data: answer.data } : { ok: false, code: 'BAD_RESPONSE' };
}

export async function openTerminal(
  bridge: MajarraBridge,
  threadId: string,
  cols: number,
  rows: number,
): Promise<{ terminalId: string; shell: string } | { problem: TerminalProblem }> {
  const r = await ask(() => bridge.invoke('terminal.open', { threadId, cols, rows }));
  if (!r.ok) return { problem: 'failed' };
  const t = r.data.terminal;
  if (isRecord(t) && typeof t.terminalId === 'string' && typeof t.shell === 'string') return { terminalId: t.terminalId, shell: t.shell };
  const problem = TERMINAL_OPEN_PROBLEMS.find((p) => p === r.data.problem);
  return { problem: problem ?? 'failed' };
}

export async function writeTerminal(bridge: MajarraBridge, terminalId: string, data: string): Promise<boolean> {
  for (let i = 0; i < data.length; i += TERMINAL_INPUT_MAX) {
    const r = await ask(() => bridge.invoke('terminal.write', { terminalId, data: data.slice(i, i + TERMINAL_INPUT_MAX) }));
    if (!r.ok || r.data.written !== true) return false;
  }
  return true;
}

export async function resizeTerminal(bridge: MajarraBridge, terminalId: string, cols: number, rows: number): Promise<void> {
  await ask(() => bridge.invoke('terminal.resize', { terminalId, cols, rows }));
}

export async function readTerminal(bridge: MajarraBridge, terminalId: string, cursor: number): Promise<TerminalRead | null> {
  const r = await ask(() => bridge.invoke('terminal.read', { terminalId, cursor }));
  if (!r.ok) return null;
  const d = r.data;
  if (typeof d.data !== 'string' || !isCount(d.cursor) || typeof d.ended !== 'boolean' || typeof d.gone !== 'boolean') return null;
  const exitCode = typeof d.exitCode === 'number' && Number.isInteger(d.exitCode) ? d.exitCode : null;
  return { data: d.data, cursor: d.cursor, skipped: d.skipped === true, ended: d.ended, exitCode, gone: d.gone };
}

export async function killTerminal(bridge: MajarraBridge, terminalId: string): Promise<void> {
  await ask(() => bridge.invoke('terminal.kill', { terminalId }));
}
