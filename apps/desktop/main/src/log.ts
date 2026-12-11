import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { patternRedactor, type Redactor } from '@majarra/core';

export type LogEntry = Readonly<Record<string, unknown>> & { readonly event: string };
export type Logger = (entry: LogEntry) => void;

/**
 * Append-only JSON-lines logger for the main process. Logging must never take
 * the app down, so write failures are swallowed. Callers log codes and URLs,
 * never payloads or secrets; as a backstop every entry passes the redactor
 * (P4-B3) before it is written, so a token that slips into one is masked.
 */
export function createFileLogger(
  file: string,
  now: () => Date = () => new Date(),
  redactor: Redactor = patternRedactor,
): Logger {
  return (entry) => {
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      const line = JSON.stringify(redactor.value({ ts: now().toISOString(), ...entry }));
      appendFileSync(file, `${line}\n`, 'utf8');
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
export function createStartupLogger(getLogsDir: () => string, now?: () => Date, redactor?: Redactor): Logger {
  let dir: string;
  try {
    dir = getLogsDir();
  } catch {
    return noopLogger;
  }
  return createFileLogger(path.join(dir, 'main.log'), now, redactor);
}
