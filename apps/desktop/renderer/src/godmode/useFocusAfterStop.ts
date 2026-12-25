import { useEffect, useRef } from 'react';

/** Where the keyboard goes on once a bar is gone with its button: the report, the message box, or the open screen's title. */
const NEXT = ['.god-report [data-focus="title"]', '.chat-composer textarea', '.view-head [data-focus="title"]'];

/** Call the answer when a button of the bar is pressed: once that button is gone, the focus is not left on the page. */
export function useFocusAfterStop(): () => void {
  const pressed = useRef(false);
  useEffect(() => {
    if (!pressed.current || document.activeElement !== document.body) return;
    pressed.current = false;
    for (const place of NEXT) {
      const next = [...document.querySelectorAll<HTMLElement>(place)].find((el) => el.closest('[inert]') === null && (typeof el.checkVisibility !== 'function' || el.checkVisibility()));
      if (next) return next.focus();
    }
  });
  return () => {
    pressed.current = true;
  };
}
