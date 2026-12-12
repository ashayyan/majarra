import { useCallback, useEffect, useRef, useState } from 'react';
import type { BrowserView, MajarraBridge } from '../bridge';
import { useT } from '../i18n';
import { closeBrowser, getBrowser, handBack, placeBrowser, takeControl, toPlace } from './api';

/** How often the panel reads the browser's state while it is shown. */
export const BROWSER_POLL_MS = 1000;

/**
 * Majarra's own browser in the chat (P11-B9). Shown while a bot has a page open: the page itself
 * is drawn by main over the frame below, which this panel measures and reports. The person can
 * take control for a step (the bots wait), hand it back, or close the browser.
 */
function sameView(a: BrowserView | null, b: BrowserView | null): boolean {
  if (a === null || b === null) return a === b;
  return a.open === b.open && a.url === b.url && a.control === b.control && a.step === b.step;
}

export function BrowserPanel({ bridge }: { bridge: MajarraBridge | null }) {
  const t = useT();
  const [view, setView] = useState<BrowserView | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const frame = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!bridge) return;
    let live = true;
    const read = async () => {
      const r = await getBrowser(bridge);
      // An unchanged answer keeps the same view, so the poll does not redraw the chat every second.
      if (live && r.ok) setView((now) => (sameView(now, r.value) ? now : r.value));
    };
    void read();
    const timer = setInterval(() => void read(), BROWSER_POLL_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [bridge]);

  const open = view?.open === true;

  // Tell main where the frame is, so the page lands on it; hide the page when the panel goes.
  useEffect(() => {
    const el = frame.current;
    if (!bridge || !open || !el) return;
    const report = () => void placeBrowser(bridge, toPlace(el.getBoundingClientRect(), true));
    report();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(report);
    observer?.observe(el);
    window.addEventListener('resize', report);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', report);
      void placeBrowser(bridge, toPlace({ left: 0, top: 0, width: 0, height: 0 }, false));
    };
  }, [bridge, open]);

  const act = useCallback(
    async (fn: (b: MajarraBridge) => ReturnType<typeof getBrowser>) => {
      if (!bridge) return;
      setBusy(true);
      const r = await fn(bridge);
      setBusy(false);
      setFailed(!r.ok);
      if (r.ok) setView(r.value);
    },
    [bridge],
  );

  if (!view || !open) return null;
  const person = view.control === 'person';
  return (
    <section className="browser-panel" aria-label={t('browserTitle')} data-control={view.control}>
      <header className="browser-head">
        <h2 className="browser-title">{t('browserTitle')}</h2>
        <p className="browser-url">
          <bdi dir="ltr">{view.url}</bdi>
        </p>
      </header>
      <p className="browser-status" role="status">
        {person ? t('browserPersonHas') : t('browserBotHas')}
        {person && view.step !== null && (
          <>
            {' '}
            <bdi dir="auto">{view.step}</bdi>
          </>
        )}
      </p>
      <div className="browser-actions">
        {person ? (
          <button type="button" className="primary" disabled={busy} onClick={() => void act(handBack)}>
            {t('browserHandBack')}
          </button>
        ) : (
          <button type="button" disabled={busy} onClick={() => void act(takeControl)}>
            {t('browserTakeControl')}
          </button>
        )}
        <button type="button" disabled={busy} onClick={() => void act(closeBrowser)}>
          {t('browserClose')}
        </button>
      </div>
      {failed && (
        <p className="browser-error" role="alert">
          {t('browserFailed')}
        </p>
      )}
      <div ref={frame} className="browser-frame" aria-hidden="true" />
    </section>
  );
}
