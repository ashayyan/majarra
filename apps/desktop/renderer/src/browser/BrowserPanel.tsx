import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import type { BrowserAction, BrowserActProblem, BrowserView, MajarraBridge } from '../bridge';
import type { MessageKey } from '../i18n';
import { actInBrowser, clearBrowser, getBrowser, handBack, placeBrowser, takeControl, toPlace, type BrowserResult } from './api';
import { WorkPanelSlot } from '../shell/WorkPanel';
import { useThisWorkPanel } from '../shell/workPanelStore';
import { BrowserSurface } from './BrowserSurface';

/** How often the panel reads the browser's state while it is shown. */
export const BROWSER_POLL_MS = 1000;

/**
 * A bot's own browser in its chat (P11-B9). Every bot has one (its own sign-ins and tabs); a chat
 * with no bot shows the shared one. Shown while the bot has a page open: the page itself is drawn
 * by main over the frame below, which this panel measures and reports. The person watches the bot
 * drive, takes control for a step (the bot waits), and while they hold it goes back and forward,
 * reloads, pastes, opens an address or switches tabs; handing back tells the bot what changed.
 * It is a tab of the work panel: the page is drawn only while that tab is on screen, and with the
 * panel closed the browser and its tabs stay alive in the background.
 */
function sameView(a: BrowserView | null, b: BrowserView | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.open === b.open &&
    a.url === b.url &&
    a.control === b.control &&
    a.step === b.step &&
    a.botId === b.botId &&
    a.title === b.title &&
    a.canGoBack === b.canGoBack &&
    a.canGoForward === b.canGoForward &&
    a.tabs.length === b.tabs.length &&
    a.tabs.every((t, i) => {
      const o = b.tabs[i];
      return o !== undefined && o.id === t.id && o.url === t.url && o.title === t.title && o.active === t.active;
    })
  );
}

const PROBLEM_WORDS: Record<BrowserActProblem, MessageKey> = {
  'not-in-control': 'botBrowserNotInControl',
  address: 'botBrowserBadAddress',
  'tab-limit': 'botBrowserTabLimit',
  'unknown-tab': 'browserFailed',
  closed: 'botBrowserClosed',
};

export function BrowserPanel({ bridge, botId = null }: { bridge: MajarraBridge | null; botId?: string | null }) {
  // Another chat's bot: its own browser, shown afresh.
  return <BotBrowserPanel key={botId ?? 'shared'} bridge={bridge} botId={botId} />;
}

function BotBrowserPanel({ bridge, botId }: { bridge: MajarraBridge | null; botId: string | null }) {
  const [view, setView] = useState<BrowserView | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const panel = useThisWorkPanel();
  const frame = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!bridge) return;
    let live = true;
    const read = async () => {
      const r = await getBrowser(bridge, botId);
      // An unchanged answer keeps the same view, so the poll does not redraw the chat every second.
      if (live && r.ok) setView((now) => (sameView(now, r.value) ? now : r.value));
    };
    void read();
    const timer = setInterval(() => void read(), BROWSER_POLL_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [bridge, botId]);

  const open = view?.open === true;
  const shown = open && (panel === null || (panel.open && panel.tab === 'browser'));

  // The bot handed the page over for a step (a sign-in, a payment): bring it to the person.
  const asked = view?.control === 'person' ? view.step : null;
  const bring = useEffectEvent(() => panel?.bring('browser'));
  useEffect(() => {
    if (open && asked !== null) bring();
  }, [open, asked]);

  // Tell main where the frame is, so the page lands on it; hide the page when the panel goes.
  useEffect(() => {
    const el = frame.current;
    if (!bridge || !shown || !el) return;
    const report = () => void placeBrowser(bridge, toPlace(el.getBoundingClientRect(), true), botId);
    report();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(report);
    observer?.observe(el);
    window.addEventListener('resize', report);
    // The panel slides and its body scrolls: neither changes the frame's size, but both move it.
    document.addEventListener('transitionend', report);
    document.addEventListener('scroll', report, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', report);
      document.removeEventListener('transitionend', report);
      document.removeEventListener('scroll', report, true);
      void placeBrowser(bridge, toPlace({ left: 0, top: 0, width: 0, height: 0 }, false), botId);
    };
  }, [bridge, shown, botId]);

  const run = useCallback(
    async (fn: (b: MajarraBridge) => Promise<BrowserResult<BrowserView>>) => {
      if (!bridge) return;
      setBusy(true);
      const r = await fn(bridge);
      setBusy(false);
      setProblem(r.ok ? null : 'browserFailed');
      if (r.ok) setView(r.value);
    },
    [bridge],
  );

  const act = useCallback(
    async (action: BrowserAction, extra: { url?: string; tabId?: number } = {}) => {
      if (!bridge) return false;
      setBusy(true);
      const r = await actInBrowser(bridge, botId, action, extra);
      setBusy(false);
      if (!r.ok) {
        setProblem('browserFailed');
        return false;
      }
      setView(r.value.view);
      setProblem(r.value.problem === null ? null : PROBLEM_WORDS[r.value.problem]);
      return r.value.done;
    },
    [bridge, botId],
  );

  if (!view || !open) return null;
  return (
    <WorkPanelSlot tab="browser" needsYou={asked !== null}>
      <BrowserSurface
        view={view}
        busy={busy}
        problem={problem}
        frame={frame}
        act={act}
        onTake={() => void run((b) => takeControl(b, botId))}
        onHandBack={() => void run((b) => handBack(b, botId))}
        onClear={() => void run((b) => clearBrowser(b, botId))}
      />
    </WorkPanelSlot>
  );
}
