import { useEffect, useId, useRef, useState } from 'react';
import type { MajarraBridge, VoiceLanguageView, VoiceModelIdView, VoiceModelView, VoiceStatusView } from '../bridge';
import { useLocale, useT, type Locale, type MessageKey } from '../i18n';
import { Skeleton } from '../states/Skeleton';
import { announceVoiceChange, cancelVoiceDownload, downloadVoice, getVoice, removeVoiceModel, setVoice, type VoiceResult } from '../voice/api';

/**
 * P12-B3: voice input. A switch, the speech model and, for a model that needs it, the language.
 * A model is downloaded only after the person says yes to its size; until the release pins its
 * files it shows as not available yet, and the mic button stays hidden.
 */

type Load = { status: 'loading' } | { status: 'error' } | { status: 'absent' } | { status: 'ready'; voice: VoiceStatusView };

const isAbsent = (code: string) => code === 'NOT_IMPLEMENTED' || code === 'NOT_HANDLED';

const MODEL_WORDS: Readonly<Record<VoiceModelIdView, { name: MessageKey; hint: MessageKey }>> = {
  'whisper-turbo': { name: 'voiceModelWhisperTurbo', hint: 'voiceModelWhisperTurboHint' },
  'cohere-transcribe': { name: 'voiceModelCohere', hint: 'voiceModelCohereHint' },
  'whisper-small': { name: 'voiceModelWhisperSmall', hint: 'voiceModelWhisperSmallHint' },
};

const FAILED_WORDS: Readonly<Record<string, MessageKey>> = {
  network: 'voiceDownloadFailedNetwork',
  checksum: 'voiceDownloadFailedChecksum',
  disk: 'voiceDownloadFailedDisk',
  unavailable: 'voiceDownloadFailedUnavailable',
};

const LANGUAGE_WORDS: Readonly<Record<VoiceLanguageView, MessageKey>> = { ar: 'voiceLanguageAr', en: 'voiceLanguageEn' };

/** A download size in the person's language, in MB under 1 GB and GB above, with Western digits. */
export function voiceSize(bytes: number, locale: Locale): string {
  const tag = locale === 'ar' ? 'ar-u-nu-latn' : 'en-US';
  const gb = bytes / 1e9;
  if (gb >= 1) return new Intl.NumberFormat(tag, { style: 'unit', unit: 'gigabyte', maximumFractionDigits: 1 }).format(gb);
  return new Intl.NumberFormat(tag, { style: 'unit', unit: 'megabyte', maximumFractionDigits: 0 }).format(Math.max(1, Math.round(bytes / 1e6)));
}

const fill = (template: string, values: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (all, key: string) => values[key] ?? all);

export function VoiceSection({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const locale = useLocale();
  const titleId = useId();
  const languageId = useId();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [asking, setAsking] = useState<VoiceModelIdView | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<MessageKey | null>(null);
  const alive = useRef(true);

  const take = (result: VoiceResult, failure: MessageKey) => {
    if (!alive.current) return;
    if (result.ok) {
      setLoad({ status: 'ready', voice: result.status });
      setFailed(null);
      announceVoiceChange();
    } else if (result.code === 'VOICE_BUSY') setFailed('voiceBusy');
    else if (result.code === 'VOICE_NOT_AVAILABLE') setFailed('voiceDownloadFailedUnavailable');
    else setFailed(failure);
  };

  const fetchVoice = async () => {
    const result = await getVoice(bridge);
    if (!alive.current) return;
    if (result.ok) setLoad({ status: 'ready', voice: result.status });
    else setLoad({ status: isAbsent(result.code) ? 'absent' : 'error' });
  };

  useEffect(() => {
    alive.current = true;
    void (async () => {
      const result = await getVoice(bridge);
      if (!alive.current) return;
      if (result.ok) setLoad({ status: 'ready', voice: result.status });
      else setLoad({ status: isAbsent(result.code) ? 'absent' : 'error' });
    })();
    return () => {
      alive.current = false;
    };
  }, [bridge]);

  const running = load.status === 'ready' && load.voice.download?.state === 'running';
  useEffect(() => {
    if (!running) return;
    const every = setInterval(() => {
      void getVoice(bridge).then((result) => {
        if (alive.current && result.ok) {
          setLoad({ status: 'ready', voice: result.status });
          if (result.status.download?.state !== 'running') announceVoiceChange();
        }
      });
    }, 1000);
    return () => clearInterval(every);
  }, [running, bridge]);

  if (load.status === 'absent') return null;
  if (load.status === 'loading') {
    return (
      <section className="phone voice-settings" aria-label={t('voiceTitle')}>
        <p className="sr-only">{t('voiceLoading')}</p>
        <Skeleton variant="list" />
      </section>
    );
  }
  if (load.status === 'error') {
    return (
      <section className="phone voice-settings" aria-label={t('voiceTitle')}>
        <div className="catalogue-sync">
          <p className="sand small">{t('voiceLoadFailed')}</p>
          <button type="button" className="btn btn-ghost" onClick={() => void fetchVoice()}>
            {t('connRetry')}
          </button>
        </div>
      </section>
    );
  }

  const { voice } = load;
  const { setting } = voice;
  const act = async (run: () => Promise<VoiceResult>, failure: MessageKey) => {
    setBusy(true);
    const result = await run();
    if (!alive.current) return;
    setBusy(false);
    take(result, failure);
  };
  const chosen = voice.models.find((m) => m.id === setting.model);
  const download = voice.download;

  const modelRow = (model: VoiceModelView) => {
    const words = MODEL_WORDS[model.id];
    const name = t(words.name);
    const size = fill(t('voiceSizeAbout'), { size: voiceSize(model.bytes, locale) });
    const downloading = download?.state === 'running' && download.model === model.id;
    const percent =
      downloading && download.totalBytes > 0 ? String(Math.min(100, Math.floor((download.receivedBytes / download.totalBytes) * 100))) : '0';
    return (
      <li key={model.id} className="voice-model" data-voice-model={model.id}>
        <label className="phone-check">
          <input
            type="radio"
            name={`${titleId}-model`}
            checked={setting.model === model.id}
            disabled={busy}
            onChange={() => void act(() => setVoice(bridge, { ...setting, model: model.id }), 'voiceSaveFailed')}
          />
          <span>{name}</span>
        </label>
        <p className="field-hint">
          {t(words.hint)} · {size}
        </p>
        {!model.available ? (
          <p className="field-hint">{t('voiceNotAvailable')}</p>
        ) : model.installed ? (
          <div className="voice-model-actions">
            <span className="field-hint">{t('voiceInstalled')}</span>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy || downloading}
              onClick={() => void act(() => removeVoiceModel(bridge, model.id), 'voiceSaveFailed')}
            >
              {t('voiceRemove')}
            </button>
          </div>
        ) : downloading ? (
          <div className="voice-model-actions">
            <span className="field-hint" role="status">
              {fill(t('voiceDownloading'), { name, percent })}
            </span>
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void act(() => cancelVoiceDownload(bridge), 'voiceSaveFailed')}>
              {t('voiceStopDownload')}
            </button>
          </div>
        ) : asking === model.id ? (
          <div className="voice-model-actions" role="group" aria-label={t('voiceDownload')}>
            <p className="small">{fill(t('voiceDownloadAsk'), { name, size: voiceSize(model.bytes, locale) })}</p>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => {
                setAsking(null);
                void act(() => downloadVoice(bridge, model.id), 'voiceDownloadFailedNetwork');
              }}
            >
              {t('voiceDownload')}
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setAsking(null)}>
              {t('voiceCancel')}
            </button>
          </div>
        ) : (
          <button type="button" className="btn btn-ghost" disabled={busy || download?.state === 'running'} onClick={() => setAsking(model.id)}>
            {t('voiceDownload')}
          </button>
        )}
        {download?.state === 'failed' && download.model === model.id && download.error !== null && (
          <p className="connections-error" role="alert">
            {t(FAILED_WORDS[download.error] ?? 'voiceDownloadFailedNetwork')}
          </p>
        )}
      </li>
    );
  };

  return (
    <section className="phone voice-settings" aria-labelledby={titleId} data-voice-ready={voice.ready}>
      <div className="catalogue-head">
        <h3 id={titleId} className="catalogue-title">
          {t('voiceTitle')}
        </h3>
        <p className="sand small">{t('voiceIntro')}</p>
      </div>
      {!voice.engine ? (
        <p className="field-hint">{t('voiceNoEngine')}</p>
      ) : (
        <>
          <label className="phone-check">
            <input
              type="checkbox"
              role="switch"
              checked={setting.on}
              disabled={busy}
              onChange={(e) => void act(() => setVoice(bridge, { ...setting, on: e.target.checked }), 'voiceSaveFailed')}
            />
            <span>{t('voiceLabel')}</span>
          </label>
          <p className="field-hint">{t('voiceModelsLabel')}</p>
          <ul className="voice-models">{voice.models.map(modelRow)}</ul>
          {chosen?.needsLanguage === true && (
            <label className="field" htmlFor={languageId}>
              <span>{t('voiceLanguageLabel')}</span>
              <select
                id={languageId}
                value={setting.language}
                disabled={busy}
                onChange={(e) =>
                  void act(() => setVoice(bridge, { ...setting, language: e.target.value === 'en' ? 'en' : 'ar' }), 'voiceSaveFailed')
                }
              >
                {(['ar', 'en'] as const).map((l) => (
                  <option key={l} value={l}>
                    {t(LANGUAGE_WORDS[l])}
                  </option>
                ))}
              </select>
            </label>
          )}
          {setting.on && <p className="field-hint">{t(voice.ready ? 'voiceReadyHint' : 'voiceNeedsModelHint')}</p>}
        </>
      )}
      {failed !== null && (
        <p className="connections-error" role="alert">
          {t(failed)}
        </p>
      )}
    </section>
  );
}
