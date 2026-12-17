/**
 * Speed pass (2026-12-17): when each step of a cold start finished, in whole ms from the main
 * process start (performance.now() in main counts from it). main.ts marks the steps and logs them
 * once, as `startup-timing`, after the window's page has loaded, so a slow start can be told apart
 * from a slow page. Only names and numbers; nothing the person wrote.
 */
export type StartupMark = 'ready' | 'store' | 'services' | 'window' | 'loaded';

export interface StartupMarks {
  /** Keep the first time this step finished. */
  mark(name: StartupMark): void;
  /** The log entry, the first time; null after that. */
  report(): ({ event: 'startup-timing' } & Partial<Record<StartupMark, number>>) | null;
}

export function createStartupMarks(now: () => number = () => performance.now()): StartupMarks {
  const at = new Map<StartupMark, number>();
  let reported = false;
  return {
    mark(name) {
      if (!at.has(name)) at.set(name, Math.round(now()));
    },
    report() {
      if (reported) return null;
      reported = true;
      return { event: 'startup-timing', ...Object.fromEntries(at) };
    },
  };
}
