import { useEffect, useId, useRef, useState } from 'react';
import { EditorConfirm } from '../bots/editorFields';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { deleteSecret, listSecrets, NO_STORE } from '../godmode/api';
import { useT } from '../i18n';
import { LoadError } from '../states/Blocks';
import { Skeleton } from '../states/Skeleton';

type Load = { status: 'loading' | 'error' | 'closed' | 'absent' } | { status: 'ready'; names: readonly string[] };

const statusOf = (code: string): 'closed' | 'absent' | 'error' => (code === NO_STORE ? 'closed' : code === 'NOT_IMPLEMENTED' || code === 'NOT_HANDLED' ? 'absent' : 'error');

/** Settings: what the vault holds, by name only, and a question before one is deleted. */
export function SavedKeysSection({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const id = useId();
  const root = useRef<HTMLElement>(null);
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [round, setRound] = useState(0);
  const [asked, setAsked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [end, setEnd] = useState<{ name: string; ok: boolean } | null>(null);
  /** What takes the focus once the button that had it is gone. */
  const [next, setNext] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void listSecrets(bridge).then((r) => {
      if (live) setLoad(r.ok ? { status: 'ready', names: r.value } : { status: statusOf(r.code) });
    });
    return () => {
      live = false;
    };
  }, [bridge, round]);
  useEffect(() => {
    if (next !== null) root.current?.querySelector<HTMLElement>(next)?.focus();
  }, [next]);

  if (load.status === 'absent') return null;
  const remove = async (name: string) => {
    if (busy) return;
    setBusy(true);
    const r = await deleteSecret(bridge, name);
    setBusy(false);
    setAsked(null);
    setEnd({ name, ok: r.ok });
    setNext(r.ok ? 'h3' : `[data-key="${name}"]`);
    if (r.ok) setLoad((was) => (was.status === 'ready' ? { status: 'ready', names: was.names.filter((n) => n !== name) } : was));
  };

  return (
    <section ref={root} className="phone" aria-labelledby={`${id}-title`}>
      <div className="catalogue-head">
        <h3 id={`${id}-title`} className="catalogue-title" tabIndex={-1}>
          {t('savedKeysTitle')}
        </h3>
        <p className="sand small">{t('savedKeysIntro')}</p>
      </div>
      {load.status === 'loading' && (
        <>
          <p className="sr-only">{t('savedKeysLoading')}</p>
          <Skeleton variant="list" />
        </>
      )}
      {load.status === 'closed' && <p className="field-hint">{t('connErrNoVault')}</p>}
      {load.status === 'error' && (
        <LoadError
          onRetry={() => {
            setLoad({ status: 'loading' });
            setRound((n) => n + 1);
          }}
        >
          {t('savedKeysLoadFailed')}
        </LoadError>
      )}
      {load.status === 'ready' && load.names.length === 0 && <p className="field-hint">{t('savedKeysEmpty')}</p>}
      {load.status === 'ready' && load.names.length > 0 && (
        <ul className="allow-rules-list" aria-labelledby={`${id}-title`}>
          {load.names.map((name) => (
            <li key={name} className="allow-rule">
              {asked === name ? (
                <EditorConfirm
                  title={fillTemplate(t('savedKeysAsk'), { name })}
                  body={t('savedKeysAskBody')}
                  keep={t('savedKeysKeep')}
                  confirm={t('savedKeysDelete')}
                  busy={busy}
                  onKeep={() => {
                    setAsked(null);
                    setNext(`[data-key="${name}"]`);
                  }}
                  onConfirm={() => void remove(name)}
                />
              ) : (
                <>
                  <bdi className="allow-rule-scope">{name}</bdi>
                  <button
                    type="button"
                    className="btn"
                    data-key={name}
                    aria-label={fillTemplate(t('savedKeysDeleteOne'), { name })}
                    onClick={() => {
                      setEnd(null);
                      setAsked(name);
                      setNext('[data-focus="keep"]');
                    }}
                  >
                    {t('savedKeysDelete')}
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <p role="status" className="field-hint">
        {end?.ok && fillTemplate(t('savedKeysGone'), { name: end.name })}
      </p>
      {end && !end.ok && (
        <p className="connections-error" role="alert">
          {t('savedKeysNotDeleted')}
        </p>
      )}
    </section>
  );
}
