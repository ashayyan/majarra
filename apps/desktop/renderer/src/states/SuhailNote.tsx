import type { ReactNode } from 'react';
import { Suhail } from '../sprites';

/**
 * Something went wrong, said by Suhail (UX-6, docs/UX.md §4): what happened and what to do, in
 * words, with the ember edge only repeating it. Suhail holds still here: an error is calm.
 * Never shows engine text; callers pass translated copy only.
 *
 * `tone="notice"`: nothing failed, the app kept a limit the person set (P2-B5: a bot's daily
 * budget). A polite status with a sky (info) edge instead of an alert with an ember one.
 */
export function SuhailNote({
  children,
  action,
  tone = 'error',
}: {
  children: ReactNode;
  action?: ReactNode;
  tone?: 'error' | 'notice';
}) {
  return (
    <div role={tone === 'notice' ? 'status' : 'alert'} className="suhail-note" data-tone={tone}>
      <Suhail scale={2} reducedMotion className="suhail-note-star" />
      <div className="suhail-note-body">
        {children}
        {action}
      </div>
    </div>
  );
}
