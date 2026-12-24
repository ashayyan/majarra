import { useEffect, useState } from 'react';
import type { CatalogueEntryView } from '../bridge';
import { connectErrorKey } from '../connections/api';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { appTitle, type ConnectAppsTools } from './appSuggestions';

type Found = { status: 'finding' } | { status: 'failed' } | { status: 'ready'; entries: CatalogueEntryView[] };

const host = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

interface ConnectAppsProps {
  apps: readonly string[];
  tools: ConnectAppsTools;
  /** A start, answer or stop is on its way: no new connection starts. */
  busy: boolean;
  /** Every app here is connected: go on with the job, saying which apps were connected. */
  onAllConnected: (apps: string[]) => void;
}

/**
 * P12-K4: the apps a job is waiting for, each with what the catalogue has for it and a Connect
 * button. The app's own sign-in page opens; once every app is connected the job goes on.
 */
export function ConnectApps({ apps, tools, busy, onAllConnected }: ConnectAppsProps) {
  const t = useT();
  const [found, setFound] = useState<Record<string, Found>>(() => Object.fromEntries(apps.map((a) => [a, { status: 'finding' }])));
  const [done, setDone] = useState<ReadonlySet<string>>(() => new Set());
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<{ url: string; code: string } | null>(null);

  useEffect(() => {
    let live = true;
    void tools.connected().then((keys) => {
      if (!live) return;
      const already = new Set((keys ?? []).filter((k) => apps.includes(k)));
      if (already.size > 0) setDone(already);
      for (const app of apps) {
        if (already.has(app)) continue;
        void tools.find(app).then((entries) => {
          if (!live) return;
          setFound((f) => ({ ...f, [app]: entries === null ? { status: 'failed' } : { status: 'ready', entries } }));
        });
      }
    });
    return () => {
      live = false;
    };
  }, [apps, tools]);

  const onConnect = async (app: string, entry: CatalogueEntryView) => {
    if (busy || pending !== null) return;
    setPending(entry.url);
    setError(null);
    const result = await tools.connect(entry);
    setPending(null);
    if (!result.ok) {
      setError({ url: entry.url, code: result.code });
      return;
    }
    const next = new Set(done);
    next.add(app);
    setDone(next);
    if (apps.every((a) => next.has(a))) onAllConnected([...apps]);
  };

  return (
    <div className="job-connect">
      <ul className="job-connect-list" aria-label={t('jobConnectList')}>
        {apps.map((app) => {
          const state = found[app] ?? { status: 'finding' };
          // What the app list has says each app's own name; until then, or with nothing found, the row does.
          const offered = !done.has(app) && state.status === 'ready' && state.entries.length > 0;
          return (
            <li key={app} className="job-connect-app" data-app={app}>
              {!offered && <p className="job-connect-name">{appTitle(app)}</p>}
              {done.has(app) ? (
                <span className="connection-tag" data-status="connected">
                  {t('connConnected')}
                </span>
              ) : state.status === 'finding' ? (
                <p className="field-hint">{t('jobConnectFinding')}</p>
              ) : state.status === 'failed' ? (
                <p className="field-hint">{t('jobConnectFindFailed')}</p>
              ) : state.entries.length === 0 ? (
                <p className="field-hint">{t('jobConnectNone')}</p>
              ) : (
                <ul className="job-connect-choices" aria-label={appTitle(app)}>
                  {state.entries.map((entry) => (
                    <li key={entry.id} className="job-connect-choice" data-tier={entry.tier}>
                      <span className="connection-words">
                        <span className="connection-name">
                          <bdi>{entry.title}</bdi>
                        </span>
                        <span className="connection-url">
                          {host(entry.url)}
                        </span>
                        <span className="catalogue-tier" data-tier={entry.tier}>
                          {t(entry.tier === 'vetted' ? 'catVetted' : 'catCommunity')}
                        </span>
                      </span>
                      <button
                        type="button"
                        className="btn btn-small"
                        aria-disabled={busy || pending !== null || undefined}
                        aria-label={fillTemplate(t('catConnectName'), { name: entry.title })}
                        onClick={() => void onConnect(app, entry)}
                      >
                        {pending === entry.url ? t('connConnecting') : t('connConnect')}
                      </button>
                      {error?.url === entry.url && (
                        <p className="connections-error" role="alert">
                          {t(connectErrorKey(error.code))}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      <p className="field-hint">{t('jobConnectHint')}</p>
    </div>
  );
}
