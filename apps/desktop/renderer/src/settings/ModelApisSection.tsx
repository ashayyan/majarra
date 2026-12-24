import { useEffect, useId, useRef, useState } from 'react';
import type { ApiEngineId, ApiProviderHealth, ApiProviderView, MajarraBridge } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { Skeleton } from '../states/Skeleton';
import {
  API_ENGINE_NAME,
  checkModelApi,
  forgetModelApiKey,
  getModelApis,
  isApiModelId,
  pasteModelApiKey,
  setModelApiModel,
  type ModelApiResult,
} from '../connections/modelApi';

/**
 * "Model APIs" (P3-F1): run bots on a model API with the person's own key, or on a model server on
 * this PC. A key is copied from the provider's site and Paste has main read the clipboard once,
 * keep the key in the vault and clear the clipboard, so no key is typed or shown here. Check lists
 * the provider's models: it sends no prompt and costs nothing.
 *
 * Subscriptions (owner, 2026-12-19): these are pay-as-you-go keys, not the person's plans, so the
 * whole section sits folded under "Pay-as-you-go API keys (advanced)"; plans sign in under Accounts.
 */

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; providers: ApiProviderView[] };

const ERROR_WORDS: Record<string, MessageKey> = {
  API_PROVIDER_CLIPBOARD_EMPTY: 'modelApiErrClipboardEmpty',
  API_PROVIDER_KEY_SHAPE: 'modelApiErrKeyShape',
  API_PROVIDER_VAULT_CLOSED: 'connErrNoVault',
  SECRET_STORE_UNAVAILABLE: 'connErrNoVault',
};

const HEALTH_WORDS: Record<ApiProviderHealth, MessageKey> = {
  ready: 'modelApiHealthReady',
  no_key: 'modelApiHealthNoKey',
  key_refused: 'modelApiHealthKeyRefused',
  not_running: 'modelApiHealthNotRunning',
  unreachable: 'modelApiHealthUnreachable',
};

export function ModelApisSection({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  return (
    <details className="setup-fold api-keys-advanced" data-api-keys-advanced>
      <summary>
        <LineIcon name="chevron" size={16} className="setup-fold-mark" />
        {t('apiKeysAdvanced')}
      </summary>
      <p className="field-hint">{t('apiKeysAdvancedHint')}</p>
      <ModelApisBody bridge={bridge} />
    </details>
  );
}

function ModelApisBody({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const titleId = useId();
  const hintId = useId();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ id: ApiEngineId; key: MessageKey; problem: boolean } | null>(null);
  const [health, setHealth] = useState<Partial<Record<ApiEngineId, ApiProviderHealth>>>({});
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    void getModelApis(bridge).then((r) => {
      if (alive.current) setLoad(r.ok ? { status: 'ready', providers: r.value } : { status: 'error' });
    });
    return () => {
      alive.current = false;
    };
  }, [bridge]);

  if (load.status === 'loading') {
    return (
      <section className="phone" aria-label={t('modelApiTitle')}>
        <p className="sr-only">{t('modelApiLoading')}</p>
        <Skeleton variant="list" />
      </section>
    );
  }
  if (load.status === 'error') {
    return (
      <section className="phone" aria-label={t('modelApiTitle')}>
        <div className="catalogue-sync">
          <p className="sand small">{t('modelApiLoadFailed')}</p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setLoad({ status: 'loading' });
              void getModelApis(bridge).then((r) => {
                if (alive.current) setLoad(r.ok ? { status: 'ready', providers: r.value } : { status: 'error' });
              });
            }}
          >
            {t('connRetry')}
          </button>
        </div>
      </section>
    );
  }

  const run = async (id: ApiEngineId, action: () => Promise<ModelApiResult<ApiProviderView[]>>, done: MessageKey) => {
    setBusy(true);
    const result = await action();
    if (!alive.current) return;
    setBusy(false);
    if (!result.ok) {
      setNotice({ id, key: ERROR_WORDS[result.code] ?? 'modelApiSaveFailed', problem: true });
      return;
    }
    setLoad({ status: 'ready', providers: result.value });
    setHealth((h) => ({ ...h, [id]: undefined }));
    setNotice({ id, key: done, problem: false });
  };

  const check = async (id: ApiEngineId) => {
    setBusy(true);
    const result = await checkModelApi(bridge, id);
    if (!alive.current) return;
    setBusy(false);
    if (!result.ok) {
      setNotice({ id, key: 'modelApiCheckFailed', problem: true });
      return;
    }
    setNotice(null);
    setHealth((h) => ({ ...h, [id]: result.value }));
  };

  return (
    <section className="phone" aria-labelledby={titleId}>
      <div className="catalogue-head">
        <h3 id={titleId} className="catalogue-title">
          {t('modelApiTitle')}
        </h3>
        <p className="sand small">{t('modelApiIntro')}</p>
        <p id={hintId} className="sand small">
          {t('modelApiModelHint')}
        </p>
      </div>
      <ul className="model-api-list">
        {load.providers.map((p) => (
          <ProviderRow
            key={`${p.id}:${p.model}`}
            provider={p}
            hintId={hintId}
            busy={busy}
            health={health[p.id]}
            notice={notice !== null && notice.id === p.id ? notice : null}
            onPaste={() => void run(p.id, () => pasteModelApiKey(bridge, p.id), 'modelApiKeySaved')}
            onForget={() => void run(p.id, () => forgetModelApiKey(bridge, p.id), 'modelApiKeyRemoved')}
            onModel={(model) => void run(p.id, () => setModelApiModel(bridge, p.id, model), 'modelApiModelSaved')}
            onCheck={() => void check(p.id)}
          />
        ))}
      </ul>
    </section>
  );
}

function ProviderRow(props: {
  provider: ApiProviderView;
  /** What to type as a model, said once above the list. */
  hintId: string;
  busy: boolean;
  health: ApiProviderHealth | undefined;
  notice: { key: MessageKey; problem: boolean } | null;
  onPaste: () => void;
  onForget: () => void;
  onModel: (model: string) => void;
  onCheck: () => void;
}) {
  const t = useT();
  const { provider: p, busy } = props;
  const ids = { name: useId(), model: useId(), problem: useId() };
  const [model, setModel] = useState(p.model);
  const typed = model.trim();
  const valid = typed === '' || isApiModelId(typed);
  const name = API_ENGINE_NAME[p.id];

  return (
    <li className="model-api-row" aria-labelledby={ids.name} data-model-api={p.id}>
      <div className="model-api-head">
        <span id={ids.name} className="model-api-name">
          {name}
        </span>
        <span className="sand small" data-model-api-key={p.place === 'local' ? 'local' : p.hasKey ? 'saved' : 'missing'}>
          {t(p.place === 'local' ? 'modelApiLocal' : p.hasKey ? 'modelApiKeySavedState' : 'modelApiKeyMissing')}
        </span>
        {p.place === 'cloud' && (
          <div className="model-api-key">
            <button type="button" className="btn" disabled={busy} onClick={props.onPaste}>
              {t('modelApiPasteKey')}
            </button>
            {p.hasKey && (
              <button type="button" className="btn" disabled={busy} onClick={props.onForget}>
                {t('modelApiRemoveKey')}
              </button>
            )}
          </div>
        )}
      </div>
      <form
        className="connections-field"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) props.onModel(typed);
        }}
      >
        <div className="phone-topic-row">
          <label className="model-api-label" htmlFor={ids.model}>
            {t('modelApiModelLabel')}
          </label>
          <input
            id={ids.model}
            className="connections-input"
            autoComplete="off"
            spellCheck={false}
            maxLength={100}
            value={model}
            aria-invalid={!valid || undefined}
            aria-describedby={valid ? props.hintId : ids.problem}
            onChange={(e) => setModel(e.target.value)}
          />
          <button type="submit" className="btn" disabled={busy || !valid || typed === p.model}>
            {t('modelApiSaveModel')}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={props.onCheck}>
            {t('modelApiCheck')}
          </button>
        </div>
        {!valid && (
          <p id={ids.problem} className="connections-error" role="alert">
            {t('modelApiModelInvalid')}
          </p>
        )}
      </form>
      {props.health !== undefined && (
        <p className="sand small" role="status" data-model-api-health={props.health}>
          {t(HEALTH_WORDS[props.health])}
        </p>
      )}
      {props.notice !== null && (
        <p className={props.notice.problem ? 'connections-error' : 'sand small'} role={props.notice.problem ? 'alert' : 'status'}>
          {t(props.notice.key)}
        </p>
      )}
    </li>
  );
}
