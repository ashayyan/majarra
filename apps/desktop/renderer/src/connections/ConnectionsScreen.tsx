import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { CONNECTION_NAME_MAX, OWN_SECTION_URLS, type ConnectionView, type MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { GroupTabs } from '../states/GroupTabs';
import { Skeleton } from '../states/Skeleton';
import { SuhailNote } from '../states/SuhailNote';
import { CONNECTION_URL_MAX, connect, connectErrorKey, isConnectionUrl, listConnections, revokeAllConnections, revokeConnection } from './api';
import { AppSearch } from './AppSearch';
import { CatalogueSection } from './CatalogueSection';
import { ConnectedApps } from './ConnectedApps';
import { GallerySection } from './gallery/GallerySection';
import type { OwnApp } from './gallery/galleryApps';
import { LocalServersSection } from './LocalServersSection';
import { GmailClientSection } from './GmailClientSection';
import { GithubClientSection } from './GithubClientSection';
import { SlackClientSection } from './SlackClientSection';

interface ConnectionsScreenProps {
  bridge: MajarraBridge;
  /** Back to the conversation (the button, or Esc anywhere in the screen). */
  onClose: () => void;
}

const errorWords = connectErrorKey;

const NO_CONNECTIONS: readonly ConnectionView[] = [];

/** Over two hundred rows: typing an address below the gallery must not draw it again. */
const Gallery = memo(GallerySection);

export const CONNECTION_GROUPS = ['apps', 'own', 'local', 'catalogue'] as const;
export type ConnectionGroup = (typeof CONNECTION_GROUPS)[number];

/** The attribute each own-client section carries once it has read its state. */
const OWN_SECTION_MARK: Readonly<Record<OwnApp, string>> = {
  gmail: 'data-gmail-status',
  calendar: 'data-gmail-status',
  drive: 'data-gmail-status',
  github: 'data-github-status',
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
  const ids = { title: useId(), note: useId(), url: useId(), name: useId(), urlHint: useId(), formError: useId() };
  const heading = useRef<HTMLHeadingElement>(null);
  const [list, setList] = useState<ListState>({ status: 'loading' });
  /** Counts changes made here to a Google or GitHub sign-in, so their own sections read theirs again. */
  const [ownChanged, setOwnChanged] = useState(0);
  /** The words in the search box, over the connected apps and the gallery alike. */
  const [query, setQuery] = useState('');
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
  /** The own-client section a gallery tile asked for, to focus once its group shows. */
  const ownFocus = useRef<OwnApp | null>(null);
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
  // Remove, in a row's menu, asks once more: focus goes to that question, and back to the row's menu
  // when the person steps back, so the keyboard never drops to the page.
  useEffect(() => {
    const root = section.current;
    const before = lastConfirming.current;
    lastConfirming.current = confirming;
    if (!root) return;
    if (confirming !== null) root.querySelector<HTMLElement>('[data-confirm]')?.focus();
    else if (before !== null) {
      const row = CSS.escape(before);
      root.querySelector<HTMLElement>(`[data-row-menu="${row}"], [data-remove="${row}"]`)?.focus();
    }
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
    const app = ownFocus.current;
    if (app === null || group !== 'own') return;
    ownFocus.current = null;
    const root = section.current;
    const mark = OWN_SECTION_MARK[app];
    const target = root?.querySelector<HTMLElement>(`[data-group="own"] [${mark}]`);
    // A set-up that is done is folded: skip what it hides and land on the first thing that can be pressed.
    const control = [...(target?.querySelectorAll<HTMLElement>('summary, button:not([disabled]), input') ?? [])].find((el) => el.tagName !== 'SUMMARY' && !el.closest('details:not([open])'));
    if (control) control.focus();
    else root?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
    target?.scrollIntoView?.({ block: 'start' });
  }, [group]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    if (confirming !== null) setConfirming(null);
    else onClose();
  };

  const openOwn = useCallback((app: OwnApp) => {
    ownFocus.current = app;
    setGroup('own');
  }, []);
  const latestSignIn = useRef(signIn);
  useEffect(() => {
    latestSignIn.current = signIn;
  });
  const connectFromGallery = useCallback((serverUrl: string, label: string) => void latestSignIn.current(serverUrl, label, 'gallery'), []);
  const galleryProblem = useMemo(() => galleryError && { url: galleryError.url, words: t(galleryError.words) }, [galleryError, t]);

  const items = list.status === 'ready' ? list.items : NO_CONNECTIONS;
  const busy = pending !== null;

  return (
    <section className="connections" aria-labelledby={ids.title} onKeyDown={onKeyDown} ref={section}>
      <header className="connections-head">
        <div className="connections-head-words">
          <h2 id={ids.title} className="connections-title" ref={heading} tabIndex={-1}>
            {t('connTitle')}
          </h2>
          <p className="connections-intro">{t('connIntro')}</p>
        </div>
        <button type="button" className="btn connections-back" onClick={onClose} aria-keyshortcuts="Escape">
          <LineIcon name="back" size={16} />
          {t('connBack')}
        </button>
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
              <AppSearch label={t('galSearchLabel')} placeholder={t('galSearchPlaceholder')} value={query} onChange={setQuery} hint={ids.note} />

              {list.status === 'loading' && (
                <div className="connections-loading">
                  <p className="sr-only">{t('connLoading')}</p>
                  <Skeleton variant="list" />
                </div>
              )}

              {list.status === 'error' && (
                <SuhailNote
                  action={
                    <button type="button" className="btn" onClick={reload}>
                      {t('connRetry')}
                    </button>
                  }
                >
                  {t(list.code === 'SECRET_STORE_UNAVAILABLE' ? 'connErrNoVault' : 'connListFailed')}
                </SuhailNote>
              )}

              {list.status === 'ready' && items.length === 0 && query === '' && (
                <p className="connections-empty" data-empty="true">
                  {t('connEmpty')}
                </p>
              )}

              <ConnectedApps
                items={items}
                query={query}
                pending={pending}
                confirming={confirming}
                onConfirm={setConfirming}
                error={rowError && { id: rowError.id, words: t(rowError.words) }}
                onSignIn={(c) => void signIn(c.serverUrl, c.name, c.id)}
                onRemove={(target) => void remove(target)}
                onOpenOwn={openOwn}
              />

              <Gallery
                bridge={bridge}
                query={query}
                noteId={ids.note}
                connections={items}
                pending={pending}
                error={galleryProblem}
                onConnect={connectFromGallery}
                onOpenOwn={openOwn}
              />

              {/* UX-12 (DESIGN F9): the app list and search come first; adding by a server address is
                  the last row, folded until asked for. */}
              <details className="connections-add-fold" open={addOpen} onToggle={(e) => setAddOpen(e.currentTarget.open)}>
                <summary>
                  <LineIcon name="chevron" size={16} className="setup-fold-mark" />
                  {t('connAddByAddress')}
                </summary>
                <form className="connections-add" onSubmit={onSubmit} noValidate>
                  <div className="connections-field">
                    <label className="field-label" htmlFor={ids.url}>
                      {t('connUrlLabel')}
                    </label>
                    <input
                      id={ids.url}
                      className="connections-input"
                      type="url"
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
                    <button type="submit" className="btn btn-primary" aria-disabled={busy || undefined} disabled={busy}>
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

              <GithubClientSection bridge={bridge} refresh={ownChanged} onChanged={() => void fetchList()} />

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
