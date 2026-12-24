import { useEffect, useRef, useState, type FormEvent, type Ref } from 'react';
import type { BrowserAction, BrowserView } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { LineIcon } from '../icons/LineIcon';
import { useT, type MessageKey } from '../i18n';
import './botBrowser.css';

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

export interface BrowserSurfaceProps {
  view: BrowserView;
  /** An answer from main is on its way: nothing else is sent. */
  busy: boolean;
  problem: MessageKey | null;
  /** Where main draws the page: the caller measures it. */
  frame: Ref<HTMLDivElement>;
  /** One step in the page, while the person has control. True when main did it. */
  act: (action: BrowserAction, extra?: { url?: string; tabId?: number }) => Promise<boolean>;
  onTake: () => void;
  onHandBack: () => void;
  onClear: () => void;
  /** Put the browser away. Absent where the place around it has its own way to close. */
  onHide?: (() => void) | undefined;
}

/**
 * A bot's browser as the person sees it: a window with its tabs and address over the page, then one
 * line that says who drives with the button that changes it, and last whose browser it is. The
 * window has a sun yellow edge while the person drives, because the bot waits for it back.
 */
export function BrowserSurface({ view, busy, problem, frame, act, onTake, onHandBack, onClear, onHide }: BrowserSurfaceProps) {
  const t = useT();
  const [asking, setAsking] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const clear = useRef<HTMLButtonElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const person = view.control === 'person';

  useEffect(() => {
    if (asking) keep.current?.focus();
  }, [asking]);
  // The page on screen has its tab in view, however many there are.
  const strip = useRef<HTMLUListElement>(null);
  const activeTab = view.tabs.find((tab) => tab.active)?.id;
  useEffect(() => {
    const tab = strip.current?.querySelector<HTMLElement>("[data-active='true']");
    if (strip.current && tab) strip.current.scrollLeft = tab.offsetLeft - strip.current.offsetLeft - 24;
  }, [activeTab]);
  const stopAsking = () => {
    setAsking(false);
    // The button comes back in the next paint; the focus goes with it.
    requestAnimationFrame(() => clear.current?.focus());
  };

  const go = async (event: FormEvent) => {
    event.preventDefault();
    const url = (draft ?? '').trim();
    if (!person || url === '') return;
    if (await act('go', { url })) setDraft(null);
  };

  return (
    <section className="browser-panel" aria-label={t('browserTitle')} data-control={view.control}>
      <div className="browser-window">
        <div className="bb-tabs">
          {/* A plain list: main draws the page, so there is no tab panel here for a tab to open. While
              the bot drives there is nothing to press, so the list itself takes the keyboard to scroll. */}
          <ul ref={strip} className="bb-tab-list" aria-label={t('botBrowserTabs')} tabIndex={person ? undefined : 0}>
            {view.tabs.map((tab) => {
              const name = tabLabel(tab, t('botBrowserEmptyTab'));
              const address = tab.url === '' || tab.url === BLANK ? undefined : tab.url;
              return (
                <li key={tab.id} className="bb-tab" data-active={tab.active} aria-current={!person && tab.active ? 'page' : undefined}>
                  {person ? (
                    <button
                      type="button"
                      className="bb-tab-name"
                      aria-current={tab.active ? 'page' : undefined}
                      disabled={busy}
                      title={address}
                      onClick={() => void act('switchTab', { tabId: tab.id })}
                    >
                      <bdi dir="auto">{name}</bdi>
                    </button>
                  ) : (
                    <span className="bb-tab-name" title={address}>
                      <bdi dir="auto">{name}</bdi>
                    </span>
                  )}
                  {person && (
                    <button
                      type="button"
                      className="btn btn-icon bb-tab-close"
                      aria-label={fillTemplate(t('botBrowserCloseNamed'), { name })}
                      title={t('botBrowserCloseTab')}
                      disabled={busy}
                      onClick={() => void act('closeTab', { tabId: tab.id })}
                    >
                      <LineIcon name="close" size={12} />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          {person && (
            <button
              type="button"
              className="btn btn-icon bb-tab-new"
              aria-label={t('botBrowserNewTab')}
              title={t('botBrowserNewTab')}
              disabled={busy}
              onClick={() => void act('newTab')}
            >
              <LineIcon name="plus" size={14} />
            </button>
          )}
        </div>

        <form className="bb-bar" onSubmit={(e) => void go(e)}>
          <button
            type="button"
            className="btn btn-icon"
            aria-label={t('botBrowserBack')}
            title={t('botBrowserBack')}
            disabled={!person || busy || !view.canGoBack}
            onClick={() => void act('back')}
          >
            <LineIcon name="back" size={16} />
          </button>
          <button
            type="button"
            className="btn btn-icon"
            aria-label={t('botBrowserForward')}
            title={t('botBrowserForward')}
            disabled={!person || busy || !view.canGoForward}
            onClick={() => void act('forward')}
          >
            <LineIcon name="chevron" size={16} />
          </button>
          <button
            type="button"
            className="btn btn-icon"
            aria-label={t('botBrowserReload')}
            title={t('botBrowserReload')}
            disabled={!person || busy}
            onClick={() => void act('reload')}
          >
            <LineIcon name="refresh" size={16} />
          </button>
          <input
            className="bb-url"
            aria-label={t('botBrowserAddress')}
            value={draft ?? view.url}
            readOnly={!person}
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            onFocus={() => {
              if (person) setDraft(view.url);
            }}
            onBlur={() => setDraft((d) => (d === view.url ? null : d))}
            onChange={(e) => setDraft(e.target.value)}
          />
          {/* Only for an address that was changed: the narrow column keeps its room for the address. */}
          {person && draft !== null && draft !== view.url && (
            <button type="submit" className="btn btn-small btn-quiet" disabled={busy}>
              {t('botBrowserGo')}
            </button>
          )}
        </form>
        <div ref={frame} className="browser-frame" aria-hidden="true" />
      </div>

      {problem !== null && (
        <p className="browser-error" role="alert">
          {t(problem)}
        </p>
      )}

      <div className="browser-drive">
        <p className="browser-status" role="status">
          <b className="bb-badge" data-control={view.control}>
            {t(person ? 'botBrowserYouHave' : 'botBrowserDriving')}
          </b>{' '}
          {/* What the bot asked for comes first: it is what the page is waiting for. */}
          {person && view.step !== null && (
            <>
              <bdi className="browser-step" dir="auto">
                {view.step}
              </bdi>{' '}
            </>
          )}
          {t(person ? 'browserPersonHas' : 'browserBotHas')}
        </p>
        <div className="browser-actions">
          {person && (
            <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void act('paste')}>
              {t('botBrowserPaste')}
            </button>
          )}
          <button type="button" className={person ? 'btn btn-primary' : 'btn'} disabled={busy} onClick={person ? onHandBack : onTake}>
            {t(person ? 'browserHandBack' : 'browserTakeControl')}
          </button>
        </div>
      </div>

      {asking ? (
        <div className="confirm" role="group" aria-label={t('botBrowserClearAsk')}>
          <p className="browser-ask">{t('botBrowserClearAsk')}</p>
          <div className="browser-actions">
            <button
              type="button"
              className="btn btn-small btn-bad-fill"
              disabled={busy}
              onClick={() => {
                setAsking(false);
                onClear();
              }}
            >
              {t('botBrowserClearYes')}
            </button>
            <button ref={keep} type="button" className="btn btn-small" disabled={busy} onClick={stopAsking}>
              {t('botBrowserClearNo')}
            </button>
          </div>
        </div>
      ) : (
        <div className="browser-foot">
          <p className="bb-whose">{t(view.botId === null ? 'botBrowserShared' : 'botBrowserOwn')}</p>
          <div className="browser-actions">
            {onHide && (
              <button type="button" className="btn btn-small btn-quiet" onClick={onHide}>
                {t('botBrowserHide')}
              </button>
            )}
            <button ref={clear} type="button" className="btn btn-small btn-quiet" disabled={busy} onClick={() => setAsking(true)}>
              {t('botBrowserClear')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
