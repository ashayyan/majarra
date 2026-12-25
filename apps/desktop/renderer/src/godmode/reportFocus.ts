import { useEffect, type RefObject } from 'react';

/** The session whose report the person asked for, until its title has the focus. */
let wanted: string | null = null;
const tellers = new Set<() => void>();

/** Puts the focus on the title of this session's report, at once or when the report is there. */
export function askForReport(sessionId: string): void {
  wanted = sessionId;
  // After the panel that holds it can be reached.
  queueMicrotask(() => tellers.forEach((tell) => tell()));
}

export function useReportFocus(sessionId: string, title: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const take = () => {
      if (wanted !== sessionId) return;
      wanted = null;
      title.current?.focus();
    };
    take();
    tellers.add(take);
    return () => void tellers.delete(take);
  }, [sessionId, title]);
}
