import { useEffectEvent, useLayoutEffect } from 'react';
import { endHeld, overlayOpen } from './escapeOrder';
import { contextFor, resolveKey, THREAD_SCOPE, THREAD_SCOPE_ATTR, type KeyAction } from './keymap';
import { readOverrides } from './overrides';

/** Any open modal dialog (today the palette) takes the keyboard; only the kill switch gets past it. */
const modalOpen = () => document.querySelector('[role="dialog"][aria-modal="true"]') !== null;

/**
 * Binds the keymap to the window. `onAction` returns false when it could not act (Ctrl+7 with
 * three threads), so the key keeps its default.
 * Bound in the commit, before the first paint (speed pass): the UI can show moments after the
 * page's load, and a shortcut pressed the moment it shows must not be lost.
 */
export function useKeymap(onAction: (action: KeyAction) => boolean): void {
  const act = useEffectEvent(onAction);
  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const action = resolveKey(e, contextFor(e.target, modalOpen()), readOverrides());
      if (action && act(action)) e.preventDefault();
    };
    // Seen before anything on the page: a drag or a voice ends, and Escape does nothing else.
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || overlayOpen() || !endHeld()) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onEscape, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onEscape, true);
      window.removeEventListener('keydown', onKey);
    };
  }, []);
}

/** Props for the element that holds the thread, so Esc there cancels the run. */
export const threadScope = { [THREAD_SCOPE_ATTR]: THREAD_SCOPE } as const;

/**
 * Put the cursor in the message box. The composer belongs to the chat view; it is found through
 * the thread scope so the chat view needs no extra wiring. False when there is none.
 */
export function focusComposer(): boolean {
  const box = composer();
  box?.focus();
  return box !== null;
}
const composer = () => document.querySelector<HTMLTextAreaElement>(`[${THREAD_SCOPE_ATTR}="${THREAD_SCOPE}"] textarea`);

/** What is written in the message box and not sent. */
export const composerWords = (): string => composer()?.value ?? '';

/** Bring the chat's waiting question on screen, with the cursor on its safe answer. False when it has none. */
export function focusQuestion(): boolean {
  const card = document.querySelector<HTMLElement>(`[${THREAD_SCOPE_ATTR}="${THREAD_SCOPE}"] .approval-card:not([data-decision])`);
  card?.scrollIntoView?.({ block: 'center' });
  card?.querySelector<HTMLElement>('[data-deny]')?.focus({ preventScroll: true });
  return card !== null;
}
