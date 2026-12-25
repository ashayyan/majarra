import { useEffect, useId, useState } from 'react';
import { showKeyField } from '../accounts/keyField';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { pictureStatus, setPictures, type PictureProviderId, type PictureStatus } from '../research/api';
import { LoadError } from '../states/Blocks';
import { Skeleton } from '../states/Skeleton';
import '../research/models.css';

/** Product names: the same in every language. */
const NAME: Readonly<Record<PictureProviderId, string>> = { openai: 'OpenAI', xai: 'xAI' };

/** Settings: which model makes pictures, on the person's own key. */
export function PictureMakerSection({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const ids = { title: useId(), model: useId(), hint: useId() };
  /** undefined: not known yet; null: it could not be read. */
  const [status, setStatus] = useState<PictureStatus | null>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    void pictureStatus(bridge).then((now) => live && setStatus(now));
    return () => void (live = false);
  }, [bridge]);

  const pick = async (now: PictureStatus, value: string) => {
    const [provider, model] = value.split(' ') as [PictureProviderId | '', string | undefined];
    const chosen = provider !== '' && model ? { provider, model } : null;
    setStatus({ ...now, chosen });
    const saved = await setPictures(bridge, chosen ?? { off: true });
    setFailed(!saved);
    setStatus(saved ?? now);
  };

  const controls = (now: PictureStatus) => {
    const { chosen } = now;
    const ready = now.providers.filter((p) => p.connected);
    const lost = chosen && !ready.some((p) => p.id === chosen.provider) ? chosen : null;
    const addKey = (id: PictureProviderId) => (
      <button type="button" className="btn" onClick={() => showKeyField(id)}>
        {t('modelPicturesAddKey')}
      </button>
    );
    if (ready.length === 0 && !lost) {
      return (
        <>
          <p className="field-hint">{t('modelPicturesNoKey')}</p>
          <div className="model-row">{addKey('openai')}</div>
        </>
      );
    }
    return (
      <>
        <div className="field-group model-one">
          <label className="field-label" htmlFor={ids.model}>
            {t('modelPicturesModel')}
          </label>
          <select id={ids.model} className="field" value={chosen ? `${chosen.provider} ${chosen.model}` : ''} aria-describedby={ids.hint} onChange={(e) => void pick(now, e.target.value)}>
            <option value="">{t('modelPicturesOff')}</option>
            {now.providers
              .filter((p) => p.connected || p.id === lost?.provider)
              .map((p) => (
                <optgroup key={p.id} label={NAME[p.id]}>
                  {[...new Set([...p.models, ...(chosen?.provider === p.id ? [chosen.model] : [])])].map((model) => (
                    <option key={model} value={`${p.id} ${model}`}>
                      {model}
                    </option>
                  ))}
                </optgroup>
              ))}
          </select>
          <p id={ids.hint} className="field-hint">
            {t(chosen ? 'modelPicturesOnHint' : 'modelPicturesOffHint')}
          </p>
        </div>
        {lost && (
          <div className="model-row">
            <p className="connections-error">{fillTemplate(t('modelPicturesKeyGone'), { name: NAME[lost.provider] })}</p>
            {addKey(lost.provider)}
          </div>
        )}
      </>
    );
  };

  return (
    <section className="phone" aria-labelledby={ids.title}>
      <div className="catalogue-head">
        <h3 id={ids.title} className="catalogue-title">
          {t('modelPicturesTitle')}
        </h3>
        <p className="sand small">{t('modelPicturesIntro')}</p>
      </div>
      {status === undefined ? (
        <Skeleton variant="list" />
      ) : status === null ? (
        <LoadError
          onRetry={() => {
            setStatus(undefined);
            void pictureStatus(bridge).then(setStatus);
          }}
        >
          {t('modelPicturesLoadFailed')}
        </LoadError>
      ) : (
        controls(status)
      )}
      {failed && (
        <p className="connections-error" role="alert">
          {t('modelSaveFailed')}
        </p>
      )}
    </section>
  );
}
