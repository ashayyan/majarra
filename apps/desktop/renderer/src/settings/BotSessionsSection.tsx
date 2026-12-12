import { useEffect, useId, useRef, useState } from 'react';
import type { BotSessionSiteView, MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { Skeleton } from '../states/Skeleton';
import { listBotSessions, signOutAllBotSites, signOutBotSite } from './botSessions';

/**
 * P12-M1: the sites Majarra's own browser stays signed in to. A sign-in made once (in a takeover
 * or with a password manager) is kept for later jobs; the browser never keeps a password. The
 * person can sign the bots out of one site at once, or of all after a second press.
 */

type Load = { status: 'loading' } | { status: 'error' } | { status: 'absent' } | { status: 'ready'; sites: BotSessionSiteView[] };

const isAbsent = (code: string) => code === 'NOT_IMPLEMENTED' || code === 'NOT_HANDLED';

export function BotSessionsSection({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const titleId = useId();
  const listId = useId();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [busy, setBusy] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const alive = useRef(true);

  const fetchSites = async () => {
    setLoad({ status: 'loading' });
    const result = await listBotSessions(bridge);
    if (!alive.current) return;
    if (result.ok) setLoad({ status: 'ready', sites: result.value });
    else setLoad({ status: isAbsent(result.code) ? 'absent' : 'error' });
  };

  useEffect(() => {
    alive.current = true;
    void (async () => {
      const result = await listBotSessions(bridge);
      if (!alive.current) return;
      if (result.ok) setLoad({ status: 'ready', sites: result.value });
      else setLoad({ status: isAbsent(result.code) ? 'absent' : 'error' });
    })();
    return () => {
      alive.current = false;
    };
  }, [bridge]);

  if (load.status === 'absent') return null;

  const head = (
    <div className="catalogue-head">
      <h3 id={titleId} className="catalogue-title">
        {t('botSessTitle')}
      </h3>
      <p className="sand small">{t('botSessIntro')}</p>
    </div>
  );

  if (load.status === 'loading') {
    return (
      <section className="phone bot-sessions" aria-labelledby={titleId}>
        {head}
        <p className="sr-only">{t('botSessLoading')}</p>
        <Skeleton variant="list" />
      </section>
    );
  }
  if (load.status === 'error') {
    return (
      <section className="phone bot-sessions" aria-labelledby={titleId}>
        {head}
        <div className="catalogue-sync">
          <p className="sand small">{t('botSessLoadFailed')}</p>
          <button type="button" className="btn btn-ghost" onClick={() => void fetchSites()}>
            {t('connRetry')}
          </button>
        </div>
      </section>
    );
  }

  const sites = load.sites;
  const signOut = async (site: string) => {
    setBusy(true);
    setNote(null);
    const result = await signOutBotSite(bridge, site);
    if (!alive.current) return;
    setBusy(false);
    if (!result.ok) {
      setNote(t('botSessFailed'));
      return;
    }
    setLoad({ status: 'ready', sites: sites.filter((s) => s.site !== site) });
    setNote(fillTemplate(t('botSessDone'), { site }));
  };
  const signOutAll = async () => {
    setBusy(true);
    setNote(null);
    const result = await signOutAllBotSites(bridge);
    if (!alive.current) return;
    setBusy(false);
    setConfirmAll(false);
    if (!result.ok) {
      setNote(t('botSessFailed'));
      return;
    }
    setLoad({ status: 'ready', sites: [] });
    setNote(t('botSessDoneAll'));
  };

  return (
    <section className="phone bot-sessions" aria-labelledby={titleId}>
      {head}
      {sites.length === 0 ? (
        <p className="sand small">{t('botSessEmpty')}</p>
      ) : (
        <ul id={listId} className="bot-sessions-list" aria-label={t('botSessListLabel')}>
          {sites.map((s) => (
            <li key={s.site} className="bot-sessions-row">
              <span dir="ltr" className="bot-sessions-site">
                {s.site}
              </span>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy}
                aria-label={fillTemplate(t('botSessSignOutOf'), { site: s.site })}
                onClick={() => void signOut(s.site)}
              >
                {t('botSessSignOut')}
              </button>
            </li>
          ))}
        </ul>
      )}
      {sites.length > 1 &&
        (confirmAll ? (
          <div className="catalogue-sync" role="group" aria-label={t('botSessSignOutAll')}>
            <p className="sand small">{fillTemplate(t('botSessConfirmAll'), { count: String(sites.length) })}</p>
            <div className="bot-sessions-confirm">
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void signOutAll()}>
                {t('botSessConfirmYes')}
              </button>
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setConfirmAll(false)}>
                {t('botSessKeep')}
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setConfirmAll(true)}>
            {t('botSessSignOutAll')}
          </button>
        ))}
      <p className="sand small" aria-live="polite">
        {note}
      </p>
    </section>
  );
}
