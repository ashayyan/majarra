import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  LOCAL_ENV_NAME_PATTERN,
  LOCAL_MCP_COMMAND_MAX,
  LOCAL_MCP_CWD_MAX,
  LOCAL_MCP_NAME_MAX,
  type LocalMcpPreview,
  type LocalMcpView,
  type MajarraBridge,
} from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { RowMenu } from '../states/RowMenu';
import { Skeleton } from '../states/Skeleton';
import {
  addLocal,
  checkLocal,
  listLocal,
  localErrorKey,
  pasteLocalValue,
  previewLocal,
  readArgs,
  readEnvNames,
  removeLocal,
  setLocalEnabled,
  type LocalResult,
} from './localMcpApi';

/**
 * Local (stdio) MCP servers: tool servers that run as programs on this PC. Only the person adds
 * one, here: they type a name, the program, its arguments (one per line) and the names of any
 * variables it needs; main shows the exact command line back, and nothing is saved or started
 * until they confirm that very preview. A variable's value goes from the clipboard into the vault
 * in main (Paste), so no value is ever typed or shown here. Each server can be checked, turned off
 * and on, and removed (with a second press); one that does not work says so in plain words.
 */

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; items: LocalMcpView[] };

const STATUS_WORDS: Record<LocalMcpView['status'], MessageKey> = {
  off: 'localStatusOff',
  needs_keys: 'localStatusNeedsKeys',
  not_started: 'localStatusNotStarted',
  ready: 'localStatusReady',
  failed: 'localStatusFailed',
};

const PROBLEM_WORDS: Record<NonNullable<LocalMcpView['problem']>, MessageKey> = {
  start_failed: 'localProblemStartFailed',
  stopped: 'localProblemStopped',
  timeout: 'localProblemTimeout',
  not_mcp: 'localProblemNotMcp',
};

const EMPTY_FORM = { name: '', command: '', args: '', env: '', cwd: '' };

export function LocalServersSection({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const ids = {
    title: useId(),
    name: useId(),
    command: useId(),
    commandHint: useId(),
    args: useId(),
    argsHint: useId(),
    env: useId(),
    envHint: useId(),
    cwd: useId(),
    cwdHint: useId(),
    confirm: useId(),
    pasteHint: useId(),
  };
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState<MessageKey | null>(null);
  const [preview, setPreview] = useState<LocalMcpPreview | null>(null);
  /** A server's id, or 'form', while a call for it is out. */
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; words: MessageKey } | null>(null);
  const [notice, setNotice] = useState('');
  const alive = useRef(true);
  const confirmHeading = useRef<HTMLHeadingElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const section = useRef<HTMLElement>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const fetchList = useCallback(async () => {
    const result = await listLocal(bridge);
    if (!alive.current) return;
    setLoad(result.ok ? { status: 'ready', items: result.value } : { status: 'error' });
  }, [bridge]);
  useEffect(() => {
    void fetchList();
  }, [fetchList]);

  useEffect(() => {
    if (preview) confirmHeading.current?.focus();
  }, [preview]);
  useEffect(() => {
    if (adding && !preview) nameField.current?.focus();
  }, [adding, preview]);

  const upsert = (view: LocalMcpView) =>
    setLoad((l) => {
      if (l.status !== 'ready') return { status: 'ready', items: [view] };
      const at = l.items.findIndex((s) => s.id === view.id);
      return { status: 'ready', items: at < 0 ? [...l.items, view] : l.items.map((s, i) => (i === at ? view : s)) };
    });

  /** One call for a row: its answer replaces the row, a refusal shows under it in words. */
  const onRow = async (id: string, action: () => Promise<LocalResult<LocalMcpView>>, done?: (view: LocalMcpView) => void) => {
    setBusy(id);
    setRowError(null);
    const result = await action();
    if (!alive.current) return;
    setBusy(null);
    if (!result.ok) {
      setRowError({ id, words: localErrorKey(result.code) });
      return;
    }
    upsert(result.value);
    done?.(result.value);
  };

  const turn = (s: LocalMcpView) => void onRow(s.id, () => setLocalEnabled(bridge, s.id, !s.enabled), startIfReady);
  const check = (id: string) => onRow(id, () => checkLocal(bridge, id));

  /** Once it is on and has every value, start it so the person sees whether it works. */
  const startIfReady = (view: LocalMcpView) => {
    if (view.status === 'not_started') void check(view.id);
  };

  const review = async (e: FormEvent) => {
    e.preventDefault();
    const name = form.name.trim();
    const command = form.command.trim();
    if (name === '' || command === '') {
      setFormError('localErrFields');
      return;
    }
    const envNames = readEnvNames(form.env);
    if (envNames.some((n) => !LOCAL_ENV_NAME_PATTERN.test(n))) {
      setFormError('localErrEnvName');
      return;
    }
    const cwd = form.cwd.trim();
    setBusy('form');
    setFormError(null);
    const result = await previewLocal(bridge, { name, command, args: readArgs(form.args), envNames, cwd: cwd === '' ? null : cwd });
    if (!alive.current) return;
    setBusy(null);
    if (result.ok) setPreview(result.value);
    else setFormError(localErrorKey(result.code));
  };

  const confirm = async () => {
    if (!preview) return;
    setBusy('form');
    const result = await addLocal(bridge, preview.confirmId);
    if (!alive.current) return;
    setBusy(null);
    setPreview(null);
    if (!result.ok) {
      setFormError(localErrorKey(result.code));
      return;
    }
    upsert(result.value);
    setForm(EMPTY_FORM);
    setAdding(false);
    setNotice(fillTemplate(t('localSaved'), { name: result.value.name }));
    startIfReady(result.value);
  };

  const remove = async (server: LocalMcpView) => {
    setConfirming(null);
    setBusy(server.id);
    const result = await removeLocal(bridge, server.id);
    if (!alive.current) return;
    setBusy(null);
    if (!result.ok) {
      setRowError({ id: server.id, words: localErrorKey(result.code) });
      return;
    }
    setLoad((l) => (l.status === 'ready' ? { status: 'ready', items: l.items.filter((s) => s.id !== server.id) } : l));
    setNotice(fillTemplate(t('localRemoved'), { name: server.name }));
  };

  const field = (key: keyof typeof EMPTY_FORM) => ({
    value: form[key],
    onChange: (e: { target: { value: string } }) => {
      setForm((f) => ({ ...f, [key]: e.target.value }));
      if (formError) setFormError(null);
    },
  });

  const items = load.status === 'ready' ? load.items : [];

  return (
    <section className="phone local-servers" aria-labelledby={ids.title} ref={section}>
      <div className="catalogue-head">
        <h3 id={ids.title} className="catalogue-title">
          {t('localTitle')}
        </h3>
        <p className="app-part-intro">{t('localIntro')}</p>
      </div>

      {load.status === 'loading' && <Skeleton variant="list" />}
      {load.status === 'error' && (
        <div className="catalogue-sync">
          <p className="sand small">{t('localListFailed')}</p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setLoad({ status: 'loading' });
              void fetchList();
            }}
          >
            {t('connRetry')}
          </button>
        </div>
      )}
      {load.status === 'ready' && items.length === 0 && <p className="connections-empty">{t('localEmpty')}</p>}

      {items.length > 0 && (
        <ul className="app-rows" aria-label={t('localListLabel')}>
          {items.map((s) => {
            const working = busy === s.id;
            return (
              <li key={s.id} className="app-row" data-local={s.id} data-status={s.status}>
                <span className="gallery-logo" aria-hidden="true">
                  <LineIcon name="terminal" />
                </span>
                <div className="app-words">
                  <span className="connection-name">
                    <bdi>{s.name}</bdi>
                  </span>
                  <code className="connection-url" title={s.commandLine}>
                    {s.commandLine}
                  </code>
                  <span className="app-state">{s.cwd === null ? t('localFolderHome') : fillTemplate(t('localFolder'), { folder: s.cwd })}</span>
                </div>
                <div className="app-end">
                  <span className="connection-tag" data-status={s.status}>
                    {working && s.status !== 'off' ? t('localChecking') : fillTemplate(t(STATUS_WORDS[s.status]), { count: String(s.toolCount ?? 0) })}
                  </span>
                  {!s.enabled && (
                    <button type="button" className="btn btn-small" disabled={busy !== null} onClick={() => turn(s)}>
                      {t('localTurnOn')}
                    </button>
                  )}
                  {(s.status === 'not_started' || s.status === 'failed') && (
                    <button type="button" className="btn btn-small" disabled={busy !== null} onClick={() => void check(s.id)}>
                      {t('localCheck')}
                    </button>
                  )}
                  <RowMenu
                    label={fillTemplate(t('moreFor'), { name: s.name })}
                    mark={s.id}
                    items={[
                      ...(s.status === 'ready' ? [{ id: 'check', label: t('localCheck'), icon: 'refresh' as const, disabled: busy !== null, run: () => void check(s.id) }] : []),
                      ...(s.enabled ? [{ id: 'off', label: t('localTurnOff'), icon: 'power' as const, disabled: busy !== null, run: () => turn(s) }] : []),
                      { id: 'remove', label: t('connRemove'), icon: 'trash' as const, bad: true, disabled: working, run: () => setConfirming(s.id) },
                    ]}
                  />
                </div>
                {s.status === 'failed' && s.problem !== null && <p className="connections-error app-more">{t(PROBLEM_WORDS[s.problem])}</p>}
                {s.envNames.length > 0 && (
                  <div className="app-more app-values" aria-describedby={ids.pasteHint}>
                    {s.envNames.map((e) => (
                      <div key={e.name} className="app-value">
                        <span>{fillTemplate(t(e.saved ? 'localEnvSaved' : 'localEnvMissing'), { name: e.name })}</span>
                        <button
                          type="button"
                          className={e.saved ? 'btn btn-small btn-quiet' : 'btn btn-small'}
                          disabled={busy !== null}
                          onClick={() =>
                            void onRow(s.id, () => pasteLocalValue(bridge, s.id, e.name), (view) => {
                              setNotice(fillTemplate(t('localValueSaved'), { name: e.name }));
                              startIfReady(view);
                            })
                          }
                        >
                          {fillTemplate(t('localPasteValue'), { name: e.name })}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                {confirming === s.id && (
                  <div className="app-more app-ask">
                    <button type="button" className="btn btn-small btn-bad" autoFocus onClick={() => void remove(s)}>
                      {fillTemplate(t('localRemoveConfirm'), { name: s.name })}
                    </button>
                    <button
                      type="button"
                      className="btn btn-small"
                      onClick={() => {
                        setConfirming(null);
                        section.current?.querySelector<HTMLElement>(`[data-row-menu="${CSS.escape(s.id)}"]`)?.focus();
                      }}
                    >
                      {t('connKeep')}
                    </button>
                  </div>
                )}
                {rowError?.id === s.id && (
                  <p className="connections-error app-more" role="alert">
                    {t(rowError.words)}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {items.some((s) => s.envNames.length > 0) && (
        <p id={ids.pasteHint} className="field-hint">
          {t('localPasteHint')}
        </p>
      )}

      {!adding && (
        <div className="catalogue-sync">
          <button type="button" className="btn" onClick={() => setAdding(true)} disabled={load.status !== 'ready'}>
            {t('localAdd')}
          </button>
        </div>
      )}

      {adding && preview === null && (
        <form className="connections-add" aria-label={t('localFormLabel')} onSubmit={(e) => void review(e)} noValidate>
          <div className="connections-field">
            <label className="field-label" htmlFor={ids.name}>
              {t('localNameLabel')}
            </label>
            <input
              id={ids.name}
              ref={nameField}
              className="connections-input"
              dir="auto"
              autoComplete="off"
              maxLength={LOCAL_MCP_NAME_MAX}
              placeholder={t('localNamePlaceholder')}
              {...field('name')}
            />
          </div>
          <div className="connections-field">
            <label className="field-label" htmlFor={ids.command}>
              {t('localCommandLabel')}
            </label>
            <input
              id={ids.command}
              className="connections-input"
              autoComplete="off"
              spellCheck={false}
              maxLength={LOCAL_MCP_COMMAND_MAX}
              placeholder={t('localCommandPlaceholder')}
              aria-describedby={ids.commandHint}
              {...field('command')}
            />
            <p id={ids.commandHint} className="field-hint">
              {t('localCommandHint')}
            </p>
          </div>
          <div className="connections-field">
            <label className="field-label" htmlFor={ids.args}>
              {t('localArgsLabel')}
            </label>
            <textarea
              id={ids.args}
              className="connections-input"
              rows={3}
              autoComplete="off"
              spellCheck={false}
              aria-describedby={ids.argsHint}
              {...field('args')}
            />
            <p id={ids.argsHint} className="field-hint">
              {t('localArgsHint')}
            </p>
          </div>
          <div className="connections-field">
            <label className="field-label" htmlFor={ids.env}>
              {t('localEnvLabel')}
            </label>
            <input
              id={ids.env}
              className="connections-input"
              autoComplete="off"
              spellCheck={false}
              aria-describedby={ids.envHint}
              {...field('env')}
            />
            <p id={ids.envHint} className="field-hint">
              {t('localEnvHint')}
            </p>
          </div>
          <div className="connections-field">
            <label className="field-label" htmlFor={ids.cwd}>
              {t('localCwdLabel')}
            </label>
            <input
              id={ids.cwd}
              className="connections-input"
              autoComplete="off"
              spellCheck={false}
              maxLength={LOCAL_MCP_CWD_MAX}
              aria-describedby={ids.cwdHint}
              {...field('cwd')}
            />
            <p id={ids.cwdHint} className="field-hint">
              {t('localCwdHint')}
            </p>
          </div>
          <div className="connections-add-row">
            <button type="submit" className="btn btn-primary" disabled={busy === 'form'}>
              {t('localReview')}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setAdding(false);
                setForm(EMPTY_FORM);
                setFormError(null);
              }}
            >
              {t('localCancel')}
            </button>
            {formError && (
              <p className="connections-error" role="alert">
                {t(formError)}
              </p>
            )}
          </div>
        </form>
      )}

      {preview !== null && (
        <section className="connections-add" aria-labelledby={ids.confirm}>
          <h4 id={ids.confirm} className="field-label" ref={confirmHeading} tabIndex={-1}>
            {t('localConfirmTitle')}
          </h4>
          <p className="sand small">{t('localConfirmIntro')}</p>
          <code className="app-command">
            {preview.commandLine}
          </code>
          <p className="sand small">
            <bdi>{fillTemplate(t('localConfirmFolder'), { folder: preview.folder })}</bdi>
          </p>
          {preview.envNames.length > 0 && (
            <p className="sand small">
              <bdi>{fillTemplate(t('localConfirmEnv'), { names: preview.envNames.join(' ') })}</bdi>
            </p>
          )}
          <div className="connections-add-row">
            <button type="button" className="btn btn-primary" disabled={busy === 'form'} onClick={() => void confirm()}>
              {t('localConfirmSave')}
            </button>
            <button type="button" className="btn" onClick={() => setPreview(null)}>
              {t('localConfirmEdit')}
            </button>
          </div>
        </section>
      )}

      {notice !== '' && (
        <p className="connections-notice" role="status" aria-live="polite">
          {notice}
        </p>
      )}
    </section>
  );
}
