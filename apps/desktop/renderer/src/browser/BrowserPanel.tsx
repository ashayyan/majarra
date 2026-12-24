import { useCallback, useEffect, useEffectEvent, useRef, useState, type FormEvent } from 'react';
import type { BrowserAction, BrowserActProblem, BrowserView, MajarraBridge } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { actInBrowser, clearBrowser, getBrowser, handBack, placeBrowser, takeControl, toPlace, type BrowserResult } from './api';
import { WorkPanelSlot } from '../shell/WorkPanel';
import { useThisWorkPanel } from '../shell/workPanel';
import './botBrowser.css';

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

const BLANK = 'about:blank';

function tabLabel(tab: { url: string; title: string }, empty: string): string {
  if (tab.title !== '') return tab.title;
  if (tab.url === '' || tab.url === BLANK) return empty;
  try {
    return new URL(tab.url).host || tab.url;
  } catch {
    return tab.url;
  }
}

export function BrowserPanel({ bridge, botId = null }: { bridge: MajarraBridge | null; botId?: string | null }) {
  // Another chat's bot: its own browser, shown afresh.
  return <BotBrowserPanel key={botId ?? 'shared'} bridge={bridge} botId={botId} />;
}

function BotBrowserPanel({ bridge, botId }: { bridge: MajarraBridge | null; botId: string | null }) {
  const t = useT();
  const [view, setView] = useState<BrowserView | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const panel = useThisWorkPanel();
  const [asking, setAsking] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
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
  const person = view.control === 'person';
  const badge = person ? t('botBrowserYouHave') : t('botBrowserDriving');

  const go = async (event: FormEvent) => {
    event.preventDefault();
    const url = (draft ?? '').trim();
    if (!person || url === '') return;
    if (await act('go', { url })) setDraft(null);
  };

  return (
    <WorkPanelSlot tab="browser" needsYou={asked !== null}>
      <section className="browser-panel" aria-label={t('browserTitle')} data-control={view.control}>
        <header className="browser-head bb-head">
          <div className="bb-head-text">
            <h2 className="browser-title">{t('browserTitle')}</h2>
            <p className="bb-whose">{view.botId === null ? t('botBrowserShared') : t('botBrowserOwn')}</p>
          </div>
          <span className="bb-badge" data-control={view.control}>
            {badge}
          </span>
        </header>

        <div className="bb-tabs" role="tablist" aria-label={t('botBrowserTabs')}>
          {view.tabs.map((tab) => (
            <div key={tab.id} className="bb-tab" data-active={tab.active}>
              <button
                type="button"
                role="tab"
                aria-selected={tab.active}
                disabled={!person || busy}
                onClick={() => void act('switchTab', { tabId: tab.id })}
              >
                <bdi dir="auto">{tabLabel(tab, t('botBrowserEmptyTab'))}</bdi>
              </button>
              {person && (
                <button
                  type="button"
                  className="bb-tab-close"
                  aria-label={t('botBrowserCloseTab')}
                  disabled={busy}
                  onClick={() => void act('closeTab', { tabId: tab.id })}
                >
                  ×
                </button>
              )}
            </div>
          ))}
          {person && (
            <button type="button" className="bb-tab-new" aria-label={t('botBrowserNewTab')} disabled={busy} onClick={() => void act('newTab')}>
              +
            </button>
          )}
        </div>

        <form className="bb-bar" onSubmit={(e) => void go(e)}>
          <button type="button" aria-label={t('botBrowserBack')} disabled={!person || busy || !view.canGoBack} onClick={() => void act('back')}>
            ←
          </button>
          <button
            type="button"
            aria-label={t('botBrowserForward')}
            disabled={!person || busy || !view.canGoForward}
            onClick={() => void act('forward')}
          >
            →
          </button>
          <button type="button" aria-label={t('botBrowserReload')} disabled={!person || busy} onClick={() => void act('reload')}>
            ↻
          </button>
          <input
            className="bb-url"
            aria-label={t('botBrowserAddress')}
            value={draft ?? view.url}
            readOnly={!person}
            spellCheck={false}
            onFocus={() => {
              if (person) setDraft(view.url);
            }}
            onBlur={() => setDraft((d) => (d === view.url ? null : d))}
            onChange={(e) => setDraft(e.target.value)}
          />
          {person && (
            <>
              <button type="submit" disabled={busy}>
                {t('botBrowserGo')}
              </button>
              <button type="button" disabled={busy} onClick={() => void act('paste')}>
                {t('botBrowserPaste')}
              </button>
            </>
          )}
        </form>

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
            <button type="button" className="primary" disabled={busy} onClick={() => void run((b) => handBack(b, botId))}>
              {t('browserHandBack')}
            </button>
          ) : (
            <button type="button" disabled={busy} onClick={() => void run((b) => takeControl(b, botId))}>
              {t('browserTakeControl')}
            </button>
          )}
          {asking ? (
            <span className="bb-ask" role="group" aria-label={t('botBrowserClearAsk')}>
              <span>{t('botBrowserClearAsk')}</span>
              <button
                type="button"
                className="danger"
                disabled={busy}
                onClick={() => {
                  setAsking(false);
                  void run((b) => clearBrowser(b, botId));
                }}
              >
                {t('botBrowserClearYes')}
              </button>
              <button type="button" disabled={busy} onClick={() => setAsking(false)}>
                {t('botBrowserClearNo')}
              </button>
            </span>
          ) : (
            <button type="button" className="bb-quiet" disabled={busy} onClick={() => setAsking(true)}>
              {t('botBrowserClear')}
            </button>
          )}
        </div>
        {problem !== null && (
          <p className="browser-error" role="alert">
            {t(problem)}
          </p>
        )}
        <div ref={frame} className="browser-frame" aria-hidden="true" />
      </section>
    </WorkPanelSlot>
  );
}
