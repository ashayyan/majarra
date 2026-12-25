import { useEffect, useId, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { LoadError } from '../states/Blocks';
import { Skeleton } from '../states/Skeleton';
import { getReadAloud, setReadAloud, type ReadAloudResult, type ReadAloudSetting } from '../voice/api';
import { startReading, stopReading, useIsReading, useReadFailed, useVoices } from '../voice/readAloud';
import '../research/models.css';

const RATES = [0.75, 1, 1.25, 1.5, 2];
const SAMPLE = 'settings-sample';

/** Settings: the voice that reads replies aloud, how fast, and a line to try it with. */
export function ReadAloudSection({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const ids = { title: useId(), voice: useId(), rate: useId() };
  const [load, setLoad] = useState<ReadAloudResult | null>(null);
  const [failed, setFailed] = useState(false);
  const voices = useVoices();
  const reading = useIsReading(SAMPLE);
  const silent = useReadFailed(SAMPLE);

  useEffect(() => {
    let live = true;
    void getReadAloud(bridge).then((now) => live && setLoad(now));
    return () => {
      live = false;
      stopReading();
    };
  }, [bridge]);

  const save = async (setting: ReadAloudSetting) => {
    stopReading();
    setLoad({ ok: true, setting });
    const saved = await setReadAloud(bridge, setting);
    setFailed(!saved.ok);
    setLoad(saved.ok ? saved : load);
  };

  const controls = (setting: ReadAloudSetting) => {
    if (voices.length === 0) return <p className="field-hint">{t('modelReadNoVoices')}</p>;
    const rates = RATES.includes(setting.rate) ? RATES : [...RATES, setting.rate].sort((a, b) => a - b);
    const names = [...new Set(voices.map((v) => v.name))].sort((a, b) => a.localeCompare(b));
    return (
      <>
        <div className="model-pair">
          <div className="field-group">
            <label className="field-label" htmlFor={ids.voice}>
              {t('modelReadVoice')}
            </label>
            <select id={ids.voice} className="field" value={setting.voice ?? ''} onChange={(e) => void save({ ...setting, voice: e.target.value || null })}>
              <option value="">{t('modelReadVoiceAuto')}</option>
              {setting.voice !== null && !names.includes(setting.voice) && <option value={setting.voice}>{fillTemplate(t('modelReadVoiceGone'), { name: setting.voice })}</option>}
              {names.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor={ids.rate}>
              {t('modelReadSpeed')}
            </label>
            <select id={ids.rate} className="field" value={setting.rate} onChange={(e) => void save({ ...setting, rate: Number(e.target.value) })}>
              {rates.map((rate) => (
                <option key={rate} value={rate}>
                  {rate === 1 ? t('modelReadSpeedNormal') : fillTemplate(t('modelReadSpeedTimes'), { rate: String(rate) })}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="model-row">
          <button type="button" className="btn" onClick={() => (reading ? stopReading() : startReading(SAMPLE, [t('modelReadSample')], setting))}>
            <LineIcon name={reading ? 'stop' : 'speaker'} size={16} />
            {t(reading ? 'modelReadStop' : 'modelReadTry')}
          </button>
        </div>
      </>
    );
  };

  return (
    <section className="phone" aria-labelledby={ids.title}>
      <div className="catalogue-head">
        <h3 id={ids.title} className="catalogue-title">
          {t('modelReadTitle')}
        </h3>
        <p className="sand small">{t('modelReadIntro')}</p>
      </div>
      {load === null ? (
        <Skeleton variant="list" />
      ) : load.ok ? (
        controls(load.setting)
      ) : (
        <LoadError
          onRetry={() => {
            setLoad(null);
            void getReadAloud(bridge).then(setLoad);
          }}
        >
          {t('modelReadLoadFailed')}
        </LoadError>
      )}
      {(failed || silent) && (
        <p className="connections-error" role="alert">
          {t(failed ? 'modelSaveFailed' : 'modelReadFailed')}
        </p>
      )}
    </section>
  );
}
