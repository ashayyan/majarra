import { useEffect, type RefObject } from 'react';
import { useT, type MessageKey } from '../i18n';

/** What Settings was opened for: one of its parts, by its title, or one rule. */
export type SettingsSpot = { readonly part: MessageKey } | { readonly ruleId: string };

/** What the person does to move on: from then on the screen is theirs. */
const THEIRS = ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const;

/** Brings that part or rule of the open group into view and gives it the focus once. Each part loads on its own, so it is held in view while the ones above it still come in. */
export function useShownPart(screen: RefObject<HTMLElement | null>, spot: SettingsSpot | undefined): void {
  const t = useT();
  const rule = spot && 'ruleId' in spot ? spot.ruleId : null;
  const title = spot && 'part' in spot ? t(spot.part) : null;
  useEffect(() => {
    const root = screen.current;
    if (!root || (rule === null && title === null)) return undefined;
    let focused = false;
    const show = () => {
      const at =
        rule === null
          ? [...root.querySelectorAll<HTMLElement>('.group-panel:not([hidden]) :is(h3, h4)')].find((h) => h.textContent === title)
          : [...root.querySelectorAll<HTMLElement>('[data-rule]')].find((row) => row.dataset['rule'] === rule);
      if (!at) return;
      if (!focused) {
        at.tabIndex = -1;
        at.focus({ preventScroll: true });
        focused = true;
      }
      at.scrollIntoView?.({ block: rule === null ? 'start' : 'center' });
    };
    const watch = new MutationObserver(show);
    const stop = () => {
      watch.disconnect();
      for (const event of THEIRS) window.removeEventListener(event, stop, true);
    };
    show();
    watch.observe(root, { childList: true, subtree: true });
    for (const event of THEIRS) window.addEventListener(event, stop, { capture: true, passive: true });
    return stop;
  }, [screen, rule, title]);
}
