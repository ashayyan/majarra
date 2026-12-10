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
