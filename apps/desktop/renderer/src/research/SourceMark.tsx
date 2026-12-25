import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { dayAndClock } from '../i18n/clock';
import { safeHref } from '../messages/markdown';
import type { Source } from './api';
import { useSources } from './sources';
import './models.css';

export interface SourceMarkProps {
  bridge: MajarraBridge;
  threadId: string;
  /** The numbers a reply names pages by, and how it wrote them: `[1]` or `[1, 4]`. */
  numbers: readonly number[];
  written: string;
}

/**
 * The pages a reply names, in its text: a link to each. A number that no page has is said in words, so that
 * nobody takes it for a source. In a chat that read no page, brackets are only brackets.
 */
export function SourceMark({ bridge, threadId, numbers, written }: SourceMarkProps) {
  const t = useT();
  const found = useSources(bridge, threadId, numbers);
  if (!found || found.size === 0) return written;
  return numbers.map((n, i) => {
    const source = found.get(n);
    if (source) return <Mark key={i} source={source} />;
    return (
      <span key={i} className="source-none">
        {fillTemplate(t('modelSourceMissing'), { n: `[${String(n)}]` })}
      </span>
    );
  });
}

/** Long enough for the pointer to reach the words that opened. */
const LEAVE_MS = 150;

function Mark({ source }: { source: Source }) {
  const t = useT();
  const id = useId();
  const [open, setOpen] = useState(false);
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(leaving.current), []);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);
  const href = safeHref(source.url);
  if (!href) return `[${String(source.n)}]`;
  const enter = () => {
    clearTimeout(leaving.current);
    setOpen(true);
  };
  const anchorName = `--source${id.replace(/\W/g, '')}`;
  return (
    <span className="source-mark" onPointerEnter={enter} onPointerLeave={() => (leaving.current = setTimeout(() => setOpen(false), LEAVE_MS))}>
      <a
        href={href}
        target="_blank"
        rel="noreferrer noopener"
        aria-label={fillTemplate(t('modelSourceNamed'), { n: String(source.n), title: source.title })}
        aria-describedby={open ? id : undefined}
        style={{ anchorName }}
        onFocus={enter}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && open) e.stopPropagation();
        }}
      >
        {source.n}
      </a>
      {open && <Tip id={id} source={source} anchor={anchorName} />}
    </span>
  );
}

function Tip({ id, source, anchor }: { id: string; source: Source; anchor: string }) {
  const t = useT();
  const tip = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = tip.current;
    if (!el || typeof el.showPopover !== 'function') return;
    // The top layer, so the list of messages does not cut it.
    el.popover = 'manual';
    el.showPopover();
  }, []);
  return (
    <span ref={tip} id={id} role="tooltip" className="source-tip" style={{ positionAnchor: anchor }}>
      <span className="source-tip-title">{source.title}</span>
      <span>{source.site}</span>
      <span>{fillTemplate(t('modelSourceRead'), { time: dayAndClock(source.readAt) })}</span>
    </span>
  );
}
