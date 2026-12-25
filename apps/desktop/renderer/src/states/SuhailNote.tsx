import type { ReactNode } from 'react';
import { LineIcon, type LineIconName } from '../icons/LineIcon';

/**
 * Something the app says in passing: what happened and what to do, in words; the icon beside them
 * only repeats it. Nothing moves here: an error is calm. Never shows engine text; callers pass
 * translated copy only.
 *
 * `tone="notice"`: nothing failed, the app kept a limit the person set (P2-B5: a bot's daily
 * budget) or has news. A polite status with an info icon, or the one given, instead of an alert.
 */
export function SuhailNote({
  children,
  action,
  tone = 'error',
  icon = tone === 'notice' ? 'info' : 'warning',
}: {
  children: ReactNode;
  action?: ReactNode;
  tone?: 'error' | 'notice';
  icon?: LineIconName;
}) {
  return (
    <div role={tone === 'notice' ? 'status' : 'alert'} className="suhail-note" data-tone={tone}>
      <LineIcon name={icon} className="suhail-note-mark" />
      <div className="suhail-note-body">
        {children}
        {action}
      </div>
    </div>
  );
}
