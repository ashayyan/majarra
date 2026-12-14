import { z } from 'zod';

/**
 * P7-B6: a terminal for a coding chat, opened only by the person's press in the chat's code panel.
 * It runs the person's own shell in the chat's git worktree (never a bot's tool, never in a chat
 * without a worktree). Output is read in order from a cursor; the kill switch and quit end every
 * terminal and what it started.
 */

export const TERMINAL_COLS_MIN = 10;
export const TERMINAL_COLS_MAX = 500;
export const TERMINAL_ROWS_MIN = 2;
export const TERMINAL_ROWS_MAX = 200;
/** Longest input one write carries (a paste); a longer paste goes in several writes. */
export const TERMINAL_INPUT_MAX = 8_000;
/** Most output characters one read answers; the rest waits for the next read. */
export const TERMINAL_READ_MAX = 64_000;
/** Most terminals open at once, over all chats. */
export const TERMINALS_MAX = 6;

export const TERMINAL_OPEN_PROBLEMS = ['no_worktree', 'unavailable', 'limit', 'failed'] as const;
export type TerminalOpenProblem = (typeof TERMINAL_OPEN_PROBLEMS)[number];

const id = z.string().min(1).max(100);
const cols = z.int().min(TERMINAL_COLS_MIN).max(TERMINAL_COLS_MAX);
const rows = z.int().min(TERMINAL_ROWS_MIN).max(TERMINAL_ROWS_MAX);

export const terminalViewSchema = z.strictObject({
  terminalId: id,
  /** The shell's program name only (powershell.exe, bash); its path stays in main. */
  shell: z.string().min(1).max(100),
});
export type TerminalView = z.output<typeof terminalViewSchema>;

export const terminalRequestSchemas = {
  // Main finds the chat's worktree itself: the window never names a folder or a program.
  'terminal.open': z.strictObject({ threadId: id, cols, rows }),
  'terminal.write': z.strictObject({ terminalId: id, data: z.string().min(1).max(TERMINAL_INPUT_MAX) }),
  'terminal.resize': z.strictObject({ terminalId: id, cols, rows }),
  // Output after this cursor; main may wait a moment for some before it answers.
  'terminal.read': z.strictObject({ terminalId: id, cursor: z.int().min(0).max(Number.MAX_SAFE_INTEGER) }),
  'terminal.kill': z.strictObject({ terminalId: id }),
} as const;

export const terminalResponseSchemas = {
  'terminal.open': z.strictObject({ terminal: terminalViewSchema.nullable(), problem: z.enum(TERMINAL_OPEN_PROBLEMS).nullable() }),
  'terminal.write': z.strictObject({ written: z.boolean() }),
  'terminal.resize': z.strictObject({ resized: z.boolean() }),
  'terminal.read': z.strictObject({
    data: z.string().max(TERMINAL_READ_MAX),
    cursor: z.int().min(0).max(Number.MAX_SAFE_INTEGER),
    /** Some output before the cursor asked for was dropped (the buffer keeps the newest only). */
    skipped: z.boolean(),
    /** The shell ended (its exit code, or null when it was killed without one). */
    ended: z.boolean(),
    exitCode: z.int().nullable(),
    /** No terminal with that id: closed, killed by the kill switch, or never opened. */
    gone: z.boolean(),
  }),
  'terminal.kill': z.strictObject({ killed: z.boolean() }),
} as const;

export type TerminalChannel = keyof typeof terminalRequestSchemas;
export const TERMINAL_CHANNELS: readonly TerminalChannel[] = Object.freeze(Object.keys(terminalRequestSchemas) as TerminalChannel[]);

export type TerminalOpenResponse = z.output<(typeof terminalResponseSchemas)['terminal.open']>;
export type TerminalWriteResponse = z.output<(typeof terminalResponseSchemas)['terminal.write']>;
export type TerminalResizeResponse = z.output<(typeof terminalResponseSchemas)['terminal.resize']>;
export type TerminalReadResponse = z.output<(typeof terminalResponseSchemas)['terminal.read']>;
export type TerminalKillResponse = z.output<(typeof terminalResponseSchemas)['terminal.kill']>;
