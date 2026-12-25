import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { offsetsOf, planRows, type RowPlan } from './virtualRows';

/** A row's height until it has been on screen and measured. */
const ESTIMATE_PX = 96;
/** Rows mounted beyond each edge of the viewport, in px, so a fast scroll never shows a blank. */
const OVERSCAN_PX = 800;
/** The viewport before the log has a size (first commit, or no layout as in tests). */
const FALLBACK_VIEWPORT_PX = 800;
/** Within this of the end, the log counts as at the end and follows new text. */
const STICK_PX = 48;

interface Options {
  /** One stable key per row, oldest first. */
  keys: readonly string[];
  /** Rows to keep mounted wherever they are: the focused row, a card waiting on the person. */
  keep: readonly string[];
  /** The person scrolled near the start: a chance to put older history in front. */
  onNearStart?: () => void;
}

export interface VirtualLog {
  attach: (el: HTMLUListElement | null) => () => void;
  plan: RowPlan[];
  /** Attach to each mounted row (with data-vkey) so its real height replaces the estimate. */
  measure: (el: HTMLElement | null) => (() => void) | undefined;
  onScroll: () => void;
  /** At the end and following new text; false once the person scrolled up. */
  pinned: boolean;
  /** Go to the end and follow new text again. */
  toEnd: () => void;
  /** Puts a row in the upper part of the log, wherever it is, and stops following new text. */
  toRow: (key: string) => void;
}

/**
 * Small in-house virtualizer for the chat log (P1.5-F2): variable heights measured with
 * ResizeObserver, overscan, kept rows, stick-to-bottom while pinned and a stable view while not
 * (older pages put in front and late measurements above keep the row in view where it was).
 */
export function useVirtualLog({ keys, keep, onNearStart }: Options): VirtualLog {
  const logEl = useRef<HTMLUListElement | null>(null);
  const [heights, setHeights] = useState<ReadonlyMap<string, number>>(() => new Map());
  const [view, setView] = useState({ top: 0, height: 0, gap: 0 });
  const [pinned, setPinned] = useState(true);
  const pinnedRef = useRef(true);
  // The first row in view and its distance from the log's top edge, read from the DOM at each
  // scroll: rows above it may change height (measured, or a page put in front) and it stays put.
  // `top` is the scrollTop it was read at, to tell a scroll still to be handled from drift.
  const anchor = useRef<{ key: string; at: number; top: number } | null>(null);
  const [anchorKey, setAnchorKey] = useState<string | null>(null);
  /** Where the last stick to the end left the log, to tell a scroll by someone else from growth. */
  const stuckAt = useRef<number | null>(null);
  const nearStart = useRef(onNearStart);
  useLayoutEffect(() => {
    nearStart.current = onNearStart;
  });

  const offsets = offsetsOf(keys, heights, ESTIMATE_PX, view.gap);
  const total = offsets[offsets.length - 1] ?? 0;
  const viewport = view.height > 0 ? view.height : FALLBACK_VIEWPORT_PX;
  const top = pinned ? Math.max(0, total - viewport) : view.top;
  const keepIndices = [...keep, ...(anchorKey && !pinned ? [anchorKey] : [])]
    .map((k) => keys.indexOf(k))
    .filter((i) => i >= 0);
  const plan = planRows(offsets, top, viewport, OVERSCAN_PX, keepIndices, view.gap);

  // One observer for the log (its viewport) and every mounted row (their heights).
  const observer = useRef<ResizeObserver | null>(null);
  const observe = useCallback((node: HTMLElement) => {
    if (typeof ResizeObserver === 'undefined') return null;
    observer.current ??= new ResizeObserver((entries) => {
      const changed = new Map<string, number>();
      for (const entry of entries) {
        const target = entry.target as HTMLElement;
        if (target.tagName === 'UL') {
          const gap = parseFloat(getComputedStyle(target).rowGap) || 0;
          setView((v) => (v.height === target.clientHeight && v.gap === gap ? v : { ...v, height: target.clientHeight, gap }));
          // A short log cannot be scrolled up, so older history is asked for at once.
          if (target.clientHeight > 0 && target.scrollHeight <= target.clientHeight + 1) nearStart.current?.();
          continue;
        }
        const key = target.dataset.vkey;
        if (!key) continue;
        const size = entry.borderBoxSize?.[0]?.blockSize ?? target.getBoundingClientRect().height;
        changed.set(key, size);
      }
      if (changed.size === 0) return;
      setHeights((prev) => {
        let next: Map<string, number> | null = null;
        for (const [key, size] of changed) {
          if (Math.abs((prev.get(key) ?? -1) - size) < 0.5) continue;
          next ??= new Map(prev);
          next.set(key, size);
        }
        return next ?? prev;
      });
    });
    observer.current.observe(node);
    return observer.current;
  }, []);

  const attach = useCallback(
    (node: HTMLUListElement | null) => {
      logEl.current = node;
      const ro = node ? observe(node) : null;
      return () => {
        if (node) ro?.unobserve(node);
        logEl.current = null;
      };
    },
    [observe],
  );

  const measure = useCallback(
    (node: HTMLElement | null) => {
      if (!node) return undefined;
      const ro = observe(node);
      return () => ro?.unobserve(node);
    },
    [observe],
  );

  // After every commit: follow the end while pinned, else keep the anchored row where it was.
  // One scrollHeight read per commit, so at most once per frame while text streams (P1.5-F1).
  useLayoutEffect(() => {
    const el = logEl.current;
    if (!el) return;
    if (pinnedRef.current) {
      // Moved up since the last stick (focus, scrollIntoView, a screen reader) and its scroll event
      // is still to come: leave it there; that event unpins the log.
      if (stuckAt.current !== null && el.scrollTop < stuckAt.current - 1) return;
      el.scrollTop = el.scrollHeight;
      stuckAt.current = el.scrollTop;
      return;
    }
    const a = anchor.current;
    const row = a && rowOf(el, a.key);
    if (!a || !row) return;
    // Scrolled since the anchor was read (wheel, keys, focus, scrollIntoView) and its scroll event
    // is still to come: leave it there; that event reads a new anchor. Correcting against the old
    // one would undo the scroll and move the row under the pointer. A scrollTop the browser only
    // clamped (the log got shorter under it) is no scroll, so drift is still corrected then.
    const clamped = el.scrollTop < a.top && el.scrollTop >= el.scrollHeight - el.clientHeight - 1;
    if (Math.abs(el.scrollTop - a.top) > 1 && !clamped) return;
    const drift = row.getBoundingClientRect().top - el.getBoundingClientRect().top - a.at;
    if (Math.abs(drift) > 1) el.scrollTop += drift;
    a.top = el.scrollTop;
  });

  const onScroll = () => {
    const el = logEl.current;
    if (!el) return;
    const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_PX;
    pinnedRef.current = atEnd;
    stuckAt.current = atEnd ? el.scrollTop : null;
    setPinned(atEnd);
    anchor.current = firstInView(el);
    setAnchorKey(anchor.current?.key ?? null);
    setView((v) => ({ ...v, top: el.scrollTop, height: el.clientHeight || v.height }));
    if (el.scrollTop < Math.max(el.clientHeight, 400)) nearStart.current?.();
  };

  const toEnd = useCallback(() => {
    pinnedRef.current = true;
    setPinned(true);
    const el = logEl.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    stuckAt.current = el.scrollTop;
  }, []);

  // The anchor mounts the row, and the commit after it moves the log until the row stands where it should.
  const toRow = useCallback((key: string) => {
    const el = logEl.current;
    if (!el) return;
    pinnedRef.current = false;
    setPinned(false);
    anchor.current = { key, at: Math.round(el.clientHeight / 5), top: el.scrollTop };
    setAnchorKey(key);
    setView((v) => ({ ...v, top: el.scrollTop }));
  }, []);

  return { attach, plan, measure, onScroll, pinned, toEnd, toRow };
}

function rowOf(log: HTMLElement, key: string): HTMLElement | null {
  for (const row of log.children) {
    if ((row as HTMLElement).dataset.vkey === key) return row as HTMLElement;
  }
  return null;
}

/** The first mounted row whose bottom is below the log's top edge, where its top sits, and the scrollTop then. */
function firstInView(log: HTMLElement): { key: string; at: number; top: number } | null {
  const edge = log.getBoundingClientRect().top;
  for (const row of log.children) {
    const key = (row as HTMLElement).dataset.vkey;
    if (!key) continue;
    const box = row.getBoundingClientRect();
    if (box.bottom > edge) return { key, at: box.top - edge, top: log.scrollTop };
  }
  return null;
}
