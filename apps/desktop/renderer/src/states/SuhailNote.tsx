import type { ReactNode } from 'react';
import { Suhail } from '../sprites';

/**
 * Something went wrong, said by Suhail (UX-6, docs/UX.md §4): what happened and what to do, in
 * words, with the ember edge only repeating it. Suhail holds still here: an error is calm.
 * Never shows engine text; callers pass translated copy only.
 */
export function SuhailNote({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div role="alert" className="suhail-note">
      <Suhail scale={2} reducedMotion className="suhail-note-star" />
      <div className="suhail-note-body">
        {children}
        {action}
      </div>
    </div>
  );
}
