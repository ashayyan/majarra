import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { CATALOGUE_QUERY_MAX, type CatalogueEntryView, type CatalogueStatusView, type MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useLocale, useT, type Locale } from '../i18n';
import { Skeleton } from '../states/Skeleton';
import { SuhailNote } from '../states/SuhailNote';
import { isStale, refreshCatalogue, searchCatalogue } from './catalogueApi';

/** Entries per page; "Show more" asks for the next one. */
export const CATALOGUE_STEP = 30;
/** Wait after the last key before searching, so typing does not search each letter. */
export const CATALOGUE_DEBOUNCE_MS = 250;

const DATE_FORMAT: Record<Locale, Intl.DateTimeFormat> = {
  ar: new Intl.DateTimeFormat('ar-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short' }),
  en: new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }),
};

interface CatalogueSectionProps {
  bridge: MajarraBridge;
  /** Server addresses the person is already signed in to. */
  connected: ReadonlySet<string>;
  /** The address a sign-in is open for, or null; main allows one at a time. */
  pending: string | null;
  /** Start the sign-in, in the person's own browser, as the add form does. */
  onConnect: (entry: CatalogueEntryView) => void;
  /** Why the last Connect from this list failed, under that entry. */
  error: { url: string; words: string } | null;
  /** For tests: the clock for "is the copy a day old". */
  now?: () => number;
}

type Results =
  | { status: 'loading' }
  | { status: 'error'; code: string }
  | { status: 'ready'; query: string; entries: CatalogueEntryView[]; total: number; more: 'idle' | 'loading' | 'failed' };

function host(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/**
 * Find an app to connect (P11-F3): the catalogue kept on the device, searched as the person types,
 * Majarra's checked apps first. Connect signs in the same way as the address form. Community
 * entries come from the public MCP registry and are marked as not checked; their text is shown as
 * plain text. The list is brought up to date on opening when it is a day old, or by the button.
 */
export function CatalogueSection({ bridge, connected, pending, onConnect, error, now = Date.now }: CatalogueSectionProps) {
  const t = useT();
  const locale = useLocale();
  const ids = { title: useId(), search: useId(), hint: useId() };
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Results>({ status: 'loading' });
  const [status, setStatus] = useState<CatalogueStatusView | null>(null);
  const [refresh, setRefresh] = useState<'idle' | 'running' | 'failed'>('idle');
  const alive = useRef(true);
  /** Only the newest search may write its answer. */
  const ticket = useRef(0);
  const refreshedOnOpen = useRef(false);
  /** The words in the box now, for a refresh that finishes after the person typed. */
  const queryRef = useRef('');
  useEffect(() => {
    queryRef.current = query;
  }, [query]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const runSearch = useCallback(
    async (words: string) => {
      const mine = ++ticket.current;
      const result = await searchCatalogue(bridge, { query: words, offset: 0, limit: CATALOGUE_STEP });
      if (!alive.current || mine !== ticket.current) return null;
      if (!result.ok) {
        setResults({ status: 'error', code: result.code });
        return null;
      }
      setResults({ status: 'ready', query: words, entries: result.value.entries, total: result.value.total, more: 'idle' });
      setStatus(result.value.status);
      return result.value.status;
    },
    [bridge],
  );

  const runRefresh = useCallback(async () => {
    setRefresh('running');
    const result = await refreshCatalogue(bridge);
    if (!alive.current) return;
    if (!result.ok) {
      setRefresh('failed');
      return;
    }
    setRefresh('idle');
    setStatus(result.value);
    await runSearch(queryRef.current);
  }, [bridge, runSearch]);

  // First page on opening; bring the copy up to date when it is a day old or was never made.
  useEffect(() => {
    void (async () => {
      const first = await runSearch('');
      if (first && !refreshedOnOpen.current && isStale(first, now())) {
        refreshedOnOpen.current = true;
        await runRefresh();
      }
    })();
    // Opening only: later searches come from typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Search as the person types, once they pause.
  const firstQuery = useRef(true);
  useEffect(() => {
    if (firstQuery.current) {
      firstQuery.current = false;
      return;
    }
    const timer = setTimeout(() => void runSearch(query), CATALOGUE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query, runSearch]);

  const showMore = async () => {
    if (results.status !== 'ready') return;
    const { query: words, entries } = results;
    setResults({ ...results, more: 'loading' });
    const mine = ticket.current;
    const result = await searchCatalogue(bridge, { query: words, offset: entries.length, limit: CATALOGUE_STEP });
    if (!alive.current || mine !== ticket.current) return;
    setResults((r) => {
      if (r.status !== 'ready' || r.query !== words) return r;
      if (!result.ok) return { ...r, more: 'failed' };
      const seen = new Set(r.entries.map((e) => e.id));
      return { ...r, entries: [...r.entries, ...result.value.entries.filter((e) => !seen.has(e.id))], total: result.value.total, more: 'idle' };
    });
  };

  const updated =
    status?.syncedAt != null ? fillTemplate(t('catUpdated'), { when: DATE_FORMAT[locale].format(new Date(status.syncedAt)) }) : t('catNeverUpdated');

  return (
    <section className="catalogue" aria-labelledby={ids.title}>
      <div className="catalogue-head">
        <h3 id={ids.title} className="catalogue-title">
          {t('catTitle')}
        </h3>
        <p className="sand small">{t('catIntro')}</p>
      </div>

      <div className="connections-field">
        <label className="field-label" htmlFor={ids.search}>
          {t('catSearchLabel')}
        </label>
        <input
          id={ids.search}
          className="connections-input"
          type="search"
          dir="auto"
          autoComplete="off"
          spellCheck={false}
          maxLength={CATALOGUE_QUERY_MAX}
          placeholder={t('catSearchPlaceholder')}
          value={query}
          aria-describedby={ids.hint}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            // Esc clears the words first; with none, it closes the screen as elsewhere.
            if (e.key === 'Escape' && query !== '') {
              e.preventDefault();
              setQuery('');
            }
          }}
        />
        <p id={ids.hint} className="field-hint">
          {t('catCommunityHint')}
        </p>
      </div>

      <div className="catalogue-sets" role="group" aria-label={t('catSetsLabel')}>
        <button
          type="button"
          className="btn btn-ghost"
          aria-pressed={query.trim().toLowerCase() === t('catSetSmallQuery')}
          onClick={() => setQuery(t('catSetSmallQuery'))}
        >
          {t('catSetSmall')}
        </button>
      </div>

      <div className="catalogue-sync">
        <p className="sand small" aria-live="polite">
          {refresh === 'running' ? t('catUpdating') : refresh === 'failed' ? t('catUpdateFailed') : updated}
        </p>
        <button type="button" className="btn btn-ghost" disabled={refresh === 'running'} aria-disabled={refresh === 'running' || undefined} onClick={() => void runRefresh()}>
          {t('catUpdate')}
        </button>
      </div>

      {results.status === 'loading' && (
        <div className="connections-loading">
          <p className="sr-only">{t('catLoading')}</p>
          <Skeleton variant="list" />
        </div>
      )}

      {results.status === 'error' && (
        <SuhailNote
          action={
            <button type="button" className="btn btn-ghost" onClick={() => void runSearch(query)}>
              {t('connRetry')}
            </button>
          }
        >
          {t('catFailed')}
        </SuhailNote>
      )}

      {results.status === 'ready' && results.entries.length === 0 && (
        <p className="connections-empty sand" data-catalogue-empty="true">
          {results.query.trim() === '' ? t('catEmpty') : fillTemplate(t('catNoMatch'), { query: results.query.trim() })}
        </p>
      )}

      {results.status === 'ready' && results.entries.length > 0 && (
        <>
          <p className="sand small" aria-live="polite">
            {fillTemplate(t('catShowing'), { shown: String(results.entries.length), total: String(results.total) })}
          </p>
          <ul className="catalogue-list" aria-label={t('catListLabel')}>
            {results.entries.map((entry) => {
              const isConnected = connected.has(entry.url);
              const waiting = pending === entry.url;
              return (
                <li key={entry.id} className="catalogue-entry" data-entry={entry.id} data-tier={entry.tier}>
                  <div className="connection-words">
                    <span className="connection-name">
                      <bdi>{entry.title}</bdi>
                    </span>
                    {entry.description !== '' && (
                      <span className="catalogue-description" dir="auto">
                        {entry.description}
                      </span>
                    )}
                    <span className="connection-url" dir="ltr">
                      {host(entry.url)}
                    </span>
                  </div>
                  <span className="catalogue-tier" data-tier={entry.tier}>
                    {t(entry.tier === 'vetted' ? 'catVetted' : 'catCommunity')}
                  </span>
                  <div className="connection-actions">
                    {isConnected ? (
                      <span className="connection-tag" data-status="connected">
                        {t('connConnected')}
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={pending !== null}
                        aria-disabled={pending !== null || undefined}
                        aria-label={fillTemplate(t('catConnectName'), { name: entry.title })}
                        onClick={() => onConnect(entry)}
                      >
                        {waiting ? t('connConnecting') : t('connConnect')}
                      </button>
                    )}
                  </div>
                  {error?.url === entry.url && (
                    <p className="connections-error connection-error" role="alert">
                      {error.words}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
          {results.entries.length < results.total && (
            <div className="catalogue-more">
              <button type="button" className="btn btn-ghost" disabled={results.more === 'loading'} onClick={() => void showMore()}>
                {results.more === 'loading' ? t('catLoadingMore') : t('catShowMore')}
              </button>
              {results.more === 'failed' && (
                <p className="connections-error" role="alert">
                  {t('catFailed')}
                </p>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
