import type { ReactNode } from 'react';
import { LineIcon } from '../icons/LineIcon';

/**
 * Something went wrong, said by Suhail (UX-6, docs/UX.md §4): what happened and what to do, in
 * words; the icon beside them only repeats it. Nothing moves here: an error is calm.
 * Never shows engine text; callers pass translated copy only.
 *
 * `tone="notice"`: nothing failed, the app kept a limit the person set (P2-B5: a bot's daily
 * budget). A polite status with an info icon instead of an alert.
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
      <LineIcon name={tone === 'notice' ? 'info' : 'warning'} className="suhail-note-mark" />
      <div className="suhail-note-body">
        {children}
        {action}
      </div>
    </div>
  );
}
