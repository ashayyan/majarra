import { useEffect } from 'react';

/** Something else may give the focus a better place first: a sheet that closes, the next row of a list. */
const WAIT_MS = 50;
const TITLE = '[data-focus="title"]';
const BOX = '.chat-composer textarea';

const canTake = (el: HTMLElement) => el.closest('[inert], [hidden]') === null && (typeof el.checkVisibility !== 'function' || el.checkVisibility());
const firstIn = (root: ParentNode, what: string) => [...root.querySelectorAll<HTMLElement>(what)].find(canTake);
/** The heading a part is named by. */
function headingOf(part: HTMLElement): HTMLElement | undefined {
  const heading = document.getElementById(part.getAttribute('aria-labelledby') ?? '');
  if (!heading || !/^H[1-6]$/.test(heading.tagName) || !canTake(heading)) return undefined;
  if (!heading.hasAttribute('tabindex')) heading.tabIndex = -1;
  return heading;
}

/** From the innermost part that is still there: its title, the message box in it, or its heading; else the message box or the open screen's title. */
function nextPlace(around: readonly HTMLElement[]): HTMLElement | undefined {
  for (const part of around) {
    if (!part.isConnected) continue;
    if (part.matches('.shell') || part === document.body) break;
    const place = firstIn(part, TITLE) ?? firstIn(part, BOX) ?? headingOf(part);
    if (place) return place;
  }
  return firstIn(document, BOX) ?? firstIn(document, `.view-head ${TITLE}`);
}

/**
 * A button that goes with what it did (an answer sent, a goal stopped, a notice put away) leaves the
 * keyboard at the top of the page. For the whole window: the focus goes on from the nearest part that is
 * still there. A focus that something took meanwhile, or that the person let go, is left alone.
 */
export function useFocusKept(): void {
  useEffect(() => {
    let last: { control: HTMLElement; around: readonly HTMLElement[] } | null = null;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const later = (run: () => void, ms: number) => {
      const timer = setTimeout(() => {
        timers.delete(timer);
        run();
      }, ms);
      timers.add(timer);
    };
    const lost = () => document.activeElement === null || document.activeElement === document.body;

    const onFocus = (e: FocusEvent) => {
      const control = e.target as HTMLElement;
      const around: HTMLElement[] = [];
      for (let up = control.parentElement; up; up = up.parentElement) around.push(up);
      last = { control, around };
    };
    // The person pressed on the page itself. A control that is off for a moment, while it works, is not that.
    const onBlur = () =>
      later(() => {
        if (last?.control.isConnected && !last.control.matches(':disabled') && lost()) last = null;
      }, 0);
    const watch = new MutationObserver(() => {
      if (last === null || last.control.isConnected) return;
      const { around } = last;
      last = null;
      later(() => lost() && nextPlace(around)?.focus(), WAIT_MS);
    });

    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', onBlur);
    watch.observe(document.body, { childList: true, subtree: true });
    return () => {
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', onBlur);
      watch.disconnect();
      timers.forEach(clearTimeout);
    };
  }, []);
}
