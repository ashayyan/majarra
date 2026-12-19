import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { CONNECTION_NAME_MAX, OWN_SECTION_URLS, type ConnectionView, type MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { GroupTabs } from '../states/GroupTabs';
import { Skeleton } from '../states/Skeleton';
import { SuhailNote } from '../states/SuhailNote';
import { CONNECTION_URL_MAX, connect, connectErrorKey, isConnectionUrl, listConnections, revokeAllConnections, revokeConnection } from './api';
import { CatalogueSection } from './CatalogueSection';
import { GallerySection } from './gallery/GallerySection';
import type { OwnApp } from './gallery/galleryApps';
import { LocalServersSection } from './LocalServersSection';
import { GmailClientSection } from './GmailClientSection';
import { GithubClientSection } from './GithubClientSection';
import { GALLERY_LOGOS } from './gallery/logos';
import { LineIcon } from '../icons/LineIcon';
import { SlackClientSection } from './SlackClientSection';

interface ConnectionsScreenProps {
  bridge: MajarraBridge;
  /** Back to the conversation (the button, or Esc anywhere in the screen). */
  onClose: () => void;
}

const errorWords = connectErrorKey;

export const CONNECTION_GROUPS = ['apps', 'own', 'local', 'catalogue'] as const;
export type ConnectionGroup = (typeof CONNECTION_GROUPS)[number];

/** The attribute each own-client section carries: GitHub's is a stable wrapper that exists
    from first render, the others mark their state read. */
const OWN_SECTION_MARK: Readonly<Record<OwnApp, string>> = {
  gmail: 'data-gmail-status',
  calendar: 'data-gmail-status',
  drive: 'data-gmail-status',
  github: 'data-own-github',
  slack: 'data-slack-mcp-status',
};

const GROUP_NAME: Readonly<Record<ConnectionGroup, MessageKey>> = {
  apps: 'connGroupApps',
  own: 'connGroupOwn',
  local: 'connGroupLocal',
  catalogue: 'connGroupCatalogue',
};

type ListState = { status: 'loading' } | { status: 'error'; code: string } | { status: 'ready'; items: ConnectionView[] };

/** The name a sign-in gets when the person leaves the name empty: the server's host. */
export function defaultName(serverUrl: string): string {
  try {
    return new URL(serverUrl).host.slice(0, CONNECTION_NAME_MAX);
  } catch {
    return '';
  }
}

/**
 * Connected apps (P6-F1): the MCP servers the person signed in to. Add one by its address (the
 * sign-in happens in their own browser, never in a window here), see each one's state, sign in
 * again when a sign-in has ended, and remove one or all. No token or secret is ever in this
 * screen's state: main answers with names, addresses and states only (see connections/api.ts).
 */
export function ConnectionsScreen({ bridge, onClose }: ConnectionsScreenProps) {
  const t = useT();
  const ids = { title: useId(), url: useId(), name: useId(), urlHint: useId(), formError: useId() };
  const heading = useRef<HTMLHeadingElement>(null);
  const [list, setList] = useState<ListState>({ status: 'loading' });
  /** Counts changes made here to a Google or GitHub sign-in, so their own sections read theirs again. */
  const [ownChanged, setOwnChanged] = useState(0);
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [formError, setFormError] = useState<MessageKey | null>(null);
  // UX-12: the add-by-address fold opens when asked for; kept here so it stays open across tabs.
  const [addOpen, setAddOpen] = useState(false);
  /** The server a sign-in is open for (main allows one at a time). */
  const [pending, setPending] = useState<string | null>(null);
  /** A row's id, or 'all', waiting for the second press that removes it. */
  const [confirming, setConfirming] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; words: MessageKey } | null>(null);
  /** A Connect from the catalogue that did not finish, by server address. */
  const [catalogueError, setCatalogueError] = useState<{ url: string; words: MessageKey } | null>(null);
  /** A Connect from the gallery (P11-F7) that did not finish, by server address. */
  const [galleryError, setGalleryError] = useState<{ url: string; words: MessageKey } | null>(null);
  const [group, setGroup] = useState<ConnectionGroup>('apps');
  /** The own-client section a gallery tile asked for, to focus once its group shows. State,
      not a ref, so pressing the jump again while already on the group scrolls again. */
  const [ownFocus, setOwnFocus] = useState<OwnApp | null>(null);
  const [notice, setNotice] = useState('');
  const alive = useRef(true);
  const section = useRef<HTMLElement>(null);
  const lastConfirming = useRef<string | null>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // Opened from the palette: start reading at the screen's title.
  useEffect(() => heading.current?.focus(), []);
  // The first press of Remove swaps the button for the confirm one: focus follows it, and goes back
  // to Remove when the person steps back, so the keyboard never drops to the page.
  useEffect(() => {
    const root = section.current;
    const before = lastConfirming.current;
    lastConfirming.current = confirming;
    if (!root) return;
    if (confirming !== null) root.querySelector<HTMLElement>('[data-confirm]')?.focus();
    else if (before !== null) root.querySelector<HTMLElement>(`[data-remove="${CSS.escape(before)}"]`)?.focus();
  }, [confirming]);

  // The first state is already 'loading', so the effect only fetches; a retry shows loading first.
  const fetchList = useCallback(async () => {
    const result = await listConnections(bridge);
    if (!alive.current) return;
    setList(result.ok ? { status: 'ready', items: result.value } : { status: 'error', code: result.code });
  }, [bridge]);
  useEffect(() => {
    void fetchList();
  }, [fetchList]);
  const reload = () => {
    setList({ status: 'loading' });
    void fetchList();
  };

  const upsert = (view: ConnectionView) =>
    setList((l) => {
      if (l.status !== 'ready') return { status: 'ready', items: [view] };
      const at = l.items.findIndex((c) => c.id === view.id);
      return { status: 'ready', items: at < 0 ? [...l.items, view] : l.items.map((c, i) => (i === at ? view : c)) };
    });
  const drop = (id: string | 'all') =>
    setList((l) => (l.status === 'ready' ? { status: 'ready', items: id === 'all' ? [] : l.items.filter((c) => c.id !== id) } : l));

  /** row: a connection's id (sign in again), 'catalogue' or 'gallery' (Connect there), or none (the form). */
  const signIn = async (serverUrl: string, label: string, row?: string) => {
    setPending(serverUrl);
    setNotice(t('connWaiting'));
    setRowError(null);
    setCatalogueError(null);
    setGalleryError(null);
    if (!row) setFormError(null);
    const result = await connect(bridge, serverUrl, label);
    if (!alive.current) return;
    setPending(null);
    if (result.ok) {
      upsert(result.value);
      if (OWN_SECTION_URLS.has(result.value.serverUrl)) setOwnChanged((n) => n + 1);
      setNotice(fillTemplate(t('connDone'), { name: result.value.name }));
      if (!row) {
        setUrl('');
        setName('');
      }
      return;
    }
    setNotice('');
    if (row === 'catalogue') setCatalogueError({ url: serverUrl, words: errorWords(result.code) });
    else if (row === 'gallery') setGalleryError({ url: serverUrl, words: errorWords(result.code) });
    else if (row) setRowError({ id: row, words: errorWords(result.code) });
    else setFormError(errorWords(result.code));
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const address = url.trim();
    if (!isConnectionUrl(address)) {
      setFormError('connErrAddress');
      return;
    }
    void signIn(address, name.trim() || defaultName(address));
  };

  const remove = async (target: ConnectionView | 'all') => {
    setConfirming(null);
    setRowError(null);
    if (target === 'all') {
      const result = await revokeAllConnections(bridge);
      if (!alive.current) return;
      if (result.ok) {
        drop('all');
        setOwnChanged((n) => n + 1);
        setNotice(t('connRemovedAll'));
        // Its row is gone: keep the keyboard on the screen, at its title.
        heading.current?.focus();
      } else setNotice(t(errorWords(result.code)));
      return;
    }
    const result = await revokeConnection(bridge, target.id);
    if (!alive.current) return;
    // Already gone in main: it is gone here too.
    if (result.ok || result.code === 'NOT_FOUND') {
      drop(target.id);
      setNotice(fillTemplate(t('connRemoved'), { name: target.name }));
      heading.current?.focus();
    } else setRowError({ id: target.id, words: errorWords(result.code) });
  };

  // A gallery tile for Google, GitHub or Slack opens Your own sign-ins at that app's section.
  useEffect(() => {
    if (ownFocus === null || group !== 'own') return;
    const app = ownFocus;
    // Consuming the request resets it; eslint's set-state-in-effect bans a direct call, so the
    // reset is scheduled — the jump still lands this frame.
    const reset = setTimeout(() => setOwnFocus(null), 0);
    const root = section.current;
    const mark = OWN_SECTION_MARK[app];
    const target = root?.querySelector<HTMLElement>(`[data-group="own"] [${mark}]`);
    const control = target?.querySelector<HTMLElement>('button:not([disabled]), input, a[href]');
    // Controls not mounted yet (still loading): focus the stable wrapper itself.
    if (control) control.focus();
    else target?.focus?.();
    target?.scrollIntoView?.({ block: 'start' });
    return () => clearTimeout(reset);
  }, [group, ownFocus]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    if (confirming !== null) setConfirming(null);
    else onClose();
  };

  const items = list.status === 'ready' ? list.items : [];
  const listed = items.filter((c) => !OWN_SECTION_URLS.has(c.serverUrl));
  const busy = pending !== null;

  return (
    <section className="connections" aria-labelledby={ids.title} onKeyDown={onKeyDown} ref={section}>
      <header className="connections-head">
        <div className="connections-head-words">
          <h2 id={ids.title} className="connections-title" ref={heading} tabIndex={-1}>
            {t('connTitle')}
          </h2>
          <p className="sand small">{t('connIntro')}</p>
        </div>
        <div className="connections-head-actions">
          {/* Straight to the GitHub sign-in under Your apps — the same focus-and-scroll the
              gallery tiles use, no separate fetch. */}
          <button
            type="button"
            className="btn btn-ghost connections-github"
            title={t('connGithubJumpHint')}
            onClick={() => {
              setOwnFocus('github');
              setGroup('own');
            }}
          >
            <svg className="line-icon" viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true" focusable="false">
              <path d={GALLERY_LOGOS['github']?.path ?? ''} />
            </svg>
            {t('connGithubJump')}
          </button>
          <button type="button" className="btn btn-ghost connections-back" onClick={onClose} aria-keyshortcuts="Escape">
            <LineIcon name="chevron" className="connections-back-mark" />
            {t('connBack')}
          </button>
        </div>
      </header>

      <p className="connections-notice" role="status" aria-live="polite">
        {notice}
      </p>

      <GroupTabs
        groups={CONNECTION_GROUPS}
        names={GROUP_NAME}
        label={t('connGroups')}
        selected={group}
        onSelect={setGroup}
        panels={{
          apps: (
            <>
              <GallerySection
                bridge={bridge}
                connections={items}
                pending={pending}
                error={galleryError && { url: galleryError.url, words: t(galleryError.words) }}
                onConnect={(serverUrl, label) => void signIn(serverUrl, label, 'gallery')}
                onOpenOwn={(app) => {
                  setOwnFocus(app);
                  setGroup('own');
                }}
              />

              {list.status === 'loading' && (
                <div className="connections-loading">
                  <p className="sr-only">{t('connLoading')}</p>
                  <Skeleton variant="list" />
                </div>
              )}

              {list.status === 'error' && (
                <SuhailNote
                  action={
                    <button type="button" className="btn btn-ghost" onClick={reload}>
                      {t('connRetry')}
                    </button>
                  }
                >
                  {t(list.code === 'SECRET_STORE_UNAVAILABLE' ? 'connErrNoVault' : 'connListFailed')}
                </SuhailNote>
              )}

              {list.status === 'ready' && items.length > listed.length && (
                <p className="sand small" data-elsewhere="true">
                  {t('connOwnElsewhere')}
                </p>
              )}

              {list.status === 'ready' && items.length === 0 && (
                <p className="connections-empty sand" data-empty="true">
                  {t('connEmpty')}
                </p>
              )}

              {items.length > 0 && (
                <>
                  {listed.length > 0 && (
                  <ul className="connections-list" aria-label={t('connListLabel')}>
                    {listed.map((c) => {
                      const needsSignIn = c.status === 'needs_sign_in';
                      const waiting = pending === c.serverUrl;
                      return (
                        <li key={c.id} className="connection" data-connection={c.id} data-status={c.status}>
                          <div className="connection-words">
                            <span className="connection-name">
                              <bdi>{c.name}</bdi>
                            </span>
                            <span className="connection-url" dir="ltr">
                              {c.serverUrl}
                            </span>
                          </div>
                          <span className="connection-tag" data-status={c.status}>
                            {t(needsSignIn ? 'connNeedsSignIn' : 'connConnected')}
                          </span>
                          <div className="connection-actions">
                            {needsSignIn && (
                              <button
                                type="button"
                                className="btn btn-ghost"
                                disabled={busy}
                                aria-disabled={busy || undefined}
                                onClick={() => void signIn(c.serverUrl, c.name, c.id)}
                              >
                                {waiting ? t('connConnecting') : t('connReconnect')}
                              </button>
                            )}
                            {confirming === c.id ? (
                              <>
                                <button type="button" className="btn btn-ghost connection-danger" data-confirm onClick={() => void remove(c)}>
                                  {fillTemplate(t('connRemoveConfirm'), { name: c.name })}
                                </button>
                                <button type="button" className="btn btn-ghost" onClick={() => setConfirming(null)}>
                                  {t('connKeep')}
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                className="btn btn-ghost"
                                data-remove={c.id}
                                disabled={waiting}
                                onClick={() => setConfirming(c.id)}
                              >
                                {t('connRemove')}
                              </button>
                            )}
                          </div>
                          {rowError?.id === c.id && (
                            <p className="connections-error connection-error" role="alert">
                              {t(rowError.words)}
                            </p>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  )}
                  <div className="connections-all">
                    {confirming === 'all' ? (
                      <>
                        <button type="button" className="btn btn-ghost connection-danger" data-confirm onClick={() => void remove('all')}>
                          {fillTemplate(t('connRemoveAllConfirm'), { count: String(items.length) })}
                        </button>
                        <button type="button" className="btn btn-ghost" onClick={() => setConfirming(null)}>
                          {t('connKeep')}
                        </button>
                      </>
                    ) : (
                      <button type="button" className="btn btn-ghost" data-remove="all" disabled={busy} onClick={() => setConfirming('all')}>
                        {t('connRemoveAll')}
                      </button>
                    )}
                  </div>
                </>
              )}

              {/* UX-12 (DESIGN F9): the app list and search come first; adding by a server address is
                  the last row, folded until asked for. */}
              <details className="connections-add-fold" open={addOpen} onToggle={(e) => setAddOpen(e.currentTarget.open)}>
                <summary>{t('connAddByAddress')}</summary>
                <form className="connections-add" onSubmit={onSubmit} noValidate>
                  <div className="connections-field">
                    <label className="field-label" htmlFor={ids.url}>
                      {t('connUrlLabel')}
                    </label>
                    <input
                      id={ids.url}
                      className="connections-input"
                      type="url"
                      dir="ltr"
                      inputMode="url"
                      autoComplete="off"
                      spellCheck={false}
                      maxLength={CONNECTION_URL_MAX}
                      placeholder={t('connUrlPlaceholder')}
                      value={url}
                      aria-invalid={formError === 'connErrAddress' || undefined}
                      aria-describedby={formError ? `${ids.urlHint} ${ids.formError}` : ids.urlHint}
                      onChange={(e) => {
                        setUrl(e.target.value);
                        if (formError === 'connErrAddress') setFormError(null);
                      }}
                    />
                    <p id={ids.urlHint} className="field-hint">
                      {t('connUrlHint')}
                    </p>
                  </div>
                  <div className="connections-field">
                    <label className="field-label" htmlFor={ids.name}>
                      {t('connNameLabel')}
                    </label>
                    <input
                      id={ids.name}
                      className="connections-input"
                      dir="auto"
                      autoComplete="off"
                      maxLength={CONNECTION_NAME_MAX}
                      placeholder={defaultName(url.trim()) || t('connNamePlaceholder')}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </div>
                  <div className="connections-add-row">
                    <button type="submit" className="btn btn-ghost" aria-disabled={busy || undefined} disabled={busy}>
                      {pending !== null && pending === url.trim() ? t('connConnecting') : t('connConnect')}
                    </button>
                    {formError && (
                      <p id={ids.formError} className="connections-error" role="alert">
                        {t(formError)}
                      </p>
                    )}
                  </div>
                </form>
              </details>
            </>
          ),
          own: (
            <>
              <GmailClientSection bridge={bridge} refresh={ownChanged} onChanged={() => void fetchList()} />

              <div data-own-github tabIndex={-1}>
                <GithubClientSection bridge={bridge} refresh={ownChanged} onChanged={() => void fetchList()} />
              </div>

              <SlackClientSection bridge={bridge} refresh={ownChanged} onChanged={() => void fetchList()} />
            </>
          ),
          local: <LocalServersSection bridge={bridge} />,
          catalogue: (
            <CatalogueSection
              bridge={bridge}
              connected={new Set(items.map((c) => c.serverUrl))}
              pending={pending}
              error={catalogueError && { url: catalogueError.url, words: t(catalogueError.words) }}
              onConnect={(entry) => void signIn(entry.url, entry.title, 'catalogue')}
            />
          ),
        }}
      />
    </section>
  );
}
