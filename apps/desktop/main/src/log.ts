import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

export type LogEntry = Readonly<Record<string, unknown>> & { readonly event: string };
export type Logger = (entry: LogEntry) => void;

/**
 * Append-only JSON-lines logger for the main process. Logging must never take
 * the app down, so write failures are swallowed. Callers log codes and URLs,
 * never payloads or secrets.
 */
export function createFileLogger(file: string, now: () => Date = () => new Date()): Logger {
  return (entry) => {
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      appendFileSync(file, `${JSON.stringify({ ts: now().toISOString(), ...entry })}\n`, 'utf8');
    } catch {
      // Nowhere safer to report a logging failure; keep running.
    }
  };
}

/** Does nothing; used when there is nowhere to write logs. */
export const noopLogger: Logger = () => {};

/**
 * Logger for app startup. Resolving the logs folder can itself throw (Electron
 * creates it inside app.getPath('logs')), and that must never stop the window,
 * or the Arabic error page, from appearing. Falls back to a no-op logger.
 */
export function createStartupLogger(getLogsDir: () => string, now?: () => Date): Logger {
  let dir: string;
  try {
    dir = getLogsDir();
  } catch {
    return noopLogger;
  }
  return createFileLogger(path.join(dir, 'main.log'), now);
}
