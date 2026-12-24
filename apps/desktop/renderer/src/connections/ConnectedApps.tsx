import { useId, useState } from 'react';
import { OWN_SECTION_URLS, type ConnectionView } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { RowMenu } from '../states/RowMenu';
import { AppLogo } from './gallery/AppLogo';
import type { OwnApp } from './gallery/galleryApps';
import { appAt, fold } from './gallery/galleryModel';

interface ConnectedAppsProps {
  items: readonly ConnectionView[];
  /** The words in the search box: they leave the matching apps here too. */
  query: string;
  /** The address a sign-in is open for, or null. */
  pending: string | null;
  /** A row's id, or 'all', waiting for the second press that removes it. */
  confirming: string | null;
  onConfirm: (target: string | null) => void;
  error: { id: string; words: string } | null;
  onSignIn: (app: ConnectionView) => void;
  onRemove: (target: ConnectionView | 'all') => void;
  /** Google, GitHub and Slack are signed in and out in their own section: this opens it. */
  onOpenOwn: (app: OwnApp) => void;
}

const matches = (app: ConnectionView, query: string): boolean => {
  const text = fold(`${app.name} ${app.serverUrl}`);
  return fold(query)
    .split(' ')
    .every((word) => text.includes(word));
};

/** The apps the bots can already use, first on the screen: one row each, one action when it needs the person, the rest, its address too, in its menu. */
export function ConnectedApps({ items, query, pending, confirming, onConfirm, error, onSignIn, onRemove, onOpenOwn }: ConnectedAppsProps) {
  const t = useT();
  const id = useId();
  /** The row whose address shows. */
  const [addressOf, setAddressOf] = useState<string | null>(null);
  const shown = items.filter((c) => matches(c, query));
  const busy = pending !== null;
  if (shown.length === 0) return null;

  return (
    <section className="app-part" aria-labelledby={id}>
      <div className="app-part-head">
        <h3 id={id} className="catalogue-title">
          {t('connListLabel')}
        </h3>
        {items.length > 1 &&
          (confirming === 'all' ? (
            <span className="app-ask">
              <button type="button" className="btn btn-small btn-bad" data-confirm onClick={() => onRemove('all')}>
                {fillTemplate(t('connRemoveAllConfirm'), { count: String(items.length) })}
              </button>
              <button type="button" className="btn btn-small" onClick={() => onConfirm(null)}>
                {t('connKeep')}
              </button>
            </span>
          ) : (
            <button type="button" className="btn btn-small btn-quiet" data-remove="all" disabled={busy} onClick={() => onConfirm('all')}>
              {t('connRemoveAll')}
            </button>
          ))}
      </div>
      <ul className="app-rows" aria-labelledby={id}>
        {shown.map((c) => {
          const known = appAt(c.serverUrl);
          const own = OWN_SECTION_URLS.has(c.serverUrl) && known?.connect.kind === 'own' ? known.connect.app : null;
          const ended = c.status === 'needs_sign_in';
          const waiting = pending === c.serverUrl;
          return (
            <li key={c.id} className="app-row" {...(own === null ? { 'data-connection': c.id } : { 'data-own-connection': own })} data-status={c.status} data-land tabIndex={-1}>
              <AppLogo id={known?.id ?? null} name={c.name} />
              <div className="app-words">
                <span className="connection-name">
                  <bdi>{c.name}</bdi>
                </span>
                {/* What it is for; an app the person added by its address has only that. */}
                {known ? (
                  <span className="app-state">{t(known.purpose)}</span>
                ) : (
                  <span className="connection-url" title={c.serverUrl}>
                    {c.serverUrl}
                  </span>
                )}
              </div>
              <div className="app-end">
                <span className="connection-tag" data-status={c.status}>
                  {t(ended ? 'connNeedsSignIn' : 'connConnected')}
                </span>
                {own !== null ? (
                  <button type="button" className="btn btn-small" aria-label={fillTemplate(t('connManageName'), { name: c.name })} onClick={() => onOpenOwn(own)}>
                    {t('connManage')}
                  </button>
                ) : (
                  <>
                    {ended && (
                      <button
                        type="button"
                        className="btn btn-small"
                        aria-disabled={busy || undefined}
                        aria-label={fillTemplate(t('actionNamed'), { action: t(waiting ? 'connConnecting' : 'connReconnect'), name: c.name })}
                        onClick={() => {
                          if (!busy) onSignIn(c);
                        }}
                      >
                        {waiting ? t('connConnecting') : t('connReconnect')}
                      </button>
                    )}
                    <RowMenu
                      label={fillTemplate(t('moreFor'), { name: c.name })}
                      mark={c.id}
                      items={[
                        ...(known
                          ? [{ id: 'address', label: t(addressOf === c.id ? 'connHideAddress' : 'connShowAddress'), icon: 'link' as const, run: () => setAddressOf(addressOf === c.id ? null : c.id) }]
                          : []),
                        { id: 'remove', label: t('connRemove'), icon: 'trash', bad: true, disabled: waiting, run: () => onConfirm(c.id) },
                      ]}
                    />
                  </>
                )}
              </div>
              {known && addressOf === c.id && (
                <p className="app-more connection-url" role="status">
                  {c.serverUrl}
                </p>
              )}
              {confirming === c.id && (
                <div className="app-more app-ask">
                  <button type="button" className="btn btn-small btn-bad" data-confirm onClick={() => onRemove(c)}>
                    {fillTemplate(t('connRemoveConfirm'), { name: c.name })}
                  </button>
                  <button type="button" className="btn btn-small" onClick={() => onConfirm(null)}>
                    {t('connKeep')}
                  </button>
                </div>
              )}
              {error?.id === c.id && (
                <p className="connections-error app-more" role="alert">
                  {error.words}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
