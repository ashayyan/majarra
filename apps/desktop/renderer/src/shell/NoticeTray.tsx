import { createContext, use, useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';

/** Every kind of notice, the most pressing first: God mode that did not open, as just asked for, a chat to bring back, which cannot wait, and an offer of help last. */
const KINDS = ['god', 'chats', 'jobs', 'routines', 'update', 'trophies', 'offers'] as const;
export type NoticeKind = (typeof KINDS)[number];
type Counts = Partial<Record<NoticeKind, number>>;

interface Tray {
  counts: Counts;
  open: boolean;
  say: (kind: NoticeKind, count: number) => void;
}
const TrayContext = createContext<Tray | null>(null);

/**
 * How many of its `count` notices a kind shows now: in the tray one notice at a time shows, the
 * first of the most pressing kind, until the person asks for the rest. Outside a tray, all of them.
 */
export function useNoticesShown(kind: NoticeKind, count: number): number {
  const tray = use(TrayContext);
  const say = tray?.say;
  useLayoutEffect(() => {
    say?.(kind, count);
    return () => say?.(kind, 0);
  }, [say, kind, count]);
  if (!tray || tray.open) return count;
  return KINDS.find((k) => tray.counts[k]) === kind ? Math.min(count, 1) : 0;
}

/**
 * The app's notices, in a row of the shell of their own (styles/notices.css): one at a time, with how
 * many more there are. One notice is all the room they take from the chat unless the person opens them.
 */
export function NoticeTray({ children }: { children: ReactNode }) {
  const t = useT();
  const root = useRef<HTMLDivElement>(null);
  const [counts, setCounts] = useState<Counts>({});
  const [asked, setAsked] = useState(false);
  const say = useCallback((kind: NoticeKind, count: number) => setCounts((now) => ((now[kind] ?? 0) === count ? now : { ...now, [kind]: count })), []);
  const total = KINDS.reduce((sum, kind) => sum + (counts[kind] ?? 0), 0);
  const open = asked && total > 1;
  // Down to one, the tray is folded again for the next that comes.
  if (asked && total <= 1) setAsked(false);
  const rest = String(total - 1);
  const tray = useMemo(() => ({ counts, open, say }), [counts, open, say]);

  // The button that answered a notice goes with it: the focus passes to the one that takes its place.
  const within = useRef(false);
  useLayoutEffect(() => {
    if (within.current && document.activeElement === document.body) root.current?.querySelector<HTMLElement>('button')?.focus();
  }, [total]);

  return (
    <TrayContext value={tray}>
      <div
        ref={root}
        className="app-notices"
        hidden={total === 0}
        onFocus={() => {
          within.current = true;
        }}
        onBlur={(e) => {
          // The person left. A button that goes with its notice says nothing here: React is mute while it removes.
          within.current = e.currentTarget.contains(e.relatedTarget);
        }}
      >
        <div className="notice-tray" data-open={open || undefined} data-more={total > 1 || undefined}>
          {children}
          {total > 1 && (
            <button
              type="button"
              className="btn btn-quiet btn-small notice-more"
              aria-expanded={open}
              aria-label={open ? undefined : fillTemplate(t('noticesMoreLabel'), { count: rest })}
              onClick={() => setAsked(!open)}
            >
              {open ? t('noticesFewer') : fillTemplate(t('noticesMore'), { count: rest })}
            </button>
          )}
        </div>
      </div>
    </TrayContext>
  );
}
