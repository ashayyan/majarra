import { useEffect, type RefObject } from 'react';
import { useT, type MessageKey } from '../i18n';

/** What Settings was opened for: one of its parts, by its title, or one rule. */
export type SettingsSpot = { readonly part: MessageKey } | { readonly ruleId: string };

/** Brings that part or rule of the open group into view and gives it the focus, once it is there: each part loads on its own. */
export function useShownPart(screen: RefObject<HTMLElement | null>, spot: SettingsSpot | undefined): void {
  const t = useT();
  const rule = spot && 'ruleId' in spot ? spot.ruleId : null;
  const title = spot && 'part' in spot ? t(spot.part) : null;
  useEffect(() => {
    const root = screen.current;
    if (!root || (rule === null && title === null)) return undefined;
    const show = (): boolean => {
      const at =
        rule === null
          ? [...root.querySelectorAll<HTMLElement>('.group-panel:not([hidden]) :is(h3, h4)')].find((h) => h.textContent === title)
          : [...root.querySelectorAll<HTMLElement>('[data-rule]')].find((row) => row.dataset['rule'] === rule);
      if (!at) return false;
      at.tabIndex = -1;
      at.focus({ preventScroll: true });
      at.scrollIntoView?.({ block: rule === null ? 'start' : 'center' });
      return true;
    };
    if (show()) return undefined;
    const watch = new MutationObserver(() => {
      if (show()) watch.disconnect();
    });
    watch.observe(root, { childList: true, subtree: true });
    // Once the person does something here, a part that comes late must not take the focus from them.
    const stop = () => watch.disconnect();
    root.addEventListener('pointerdown', stop, { once: true });
    root.addEventListener('keydown', stop, { once: true });
    return () => {
      stop();
      root.removeEventListener('pointerdown', stop);
      root.removeEventListener('keydown', stop);
    };
  }, [screen, rule, title]);
}
