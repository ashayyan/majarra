/**
 * Machines (owner, 2026-12-19): the places a bot can work besides this PC: a WSL distro, a Linux
 * or Windows server over SSH, or a Docker container. The person adds, checks and removes them
 * here and picks one per bot in its editor. Majarra never asks for or keeps a password and never
 * opens a key file: SSH uses the person's own key or ssh agent, and each CLI must be installed and
 * signed in on that machine by the person.
 */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { MajarraBridge } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { Skeleton } from '../states/Skeleton';
import {
  DOCKER_NAME,
  SSH_HOST,
  SSH_USER,
  WSL_DISTRO,
  addMachine,
  checkMachine,
  listMachines,
  removeMachine,
  wslDistros,
  type MachineCheckView,
  type MachineDraft,
  type MachineProblem,
  type MachineView,
} from './machines';

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; machines: MachineView[] };
type Kind = MachineDraft['kind'];

const PROBLEM_WORDS: Record<MachineProblem, MessageKey> = {
  tool_missing: 'machineProblemToolMissing',
  unreachable: 'machineProblemUnreachable',
  host_key: 'machineProblemHostKey',
  auth: 'machineProblemAuth',
  no_container: 'machineProblemNoContainer',
  no_distro: 'machineProblemNoDistro',
  unknown: 'machineProblemUnknown',
};

const KIND_WORDS: Record<Kind, MessageKey> = { wsl: 'machineKindWsl', ssh: 'machineKindSsh', docker: 'machineKindDocker' };

const ADD_ERRORS: Record<string, MessageKey> = {
  MACHINE_LIMIT: 'machineErrLimit',
  MACHINE_KEY_FILE: 'machineErrKeyFile',
  INVALID_PAYLOAD: 'machineErrInvalid',
};

/** What sits under a machine's name: where it is, never a secret (there are none to show). */
function where(m: MachineView): string {
  if (m.kind === 'wsl') return m.distro;
  if (m.kind === 'ssh') return `${m.user}@${m.host}:${String(m.port)} · ${m.workdir}`;
  return `${m.context !== null ? `${m.context} · ` : ''}${m.container} · ${m.workdir}`;
}

const isAbsolutePosix = (v: string): boolean => v.startsWith('/') && !v.split('/').includes('..');
const isAbsoluteWindows = (v: string): boolean => /^[A-Za-z]:\\/.test(v) && !/["%^&|<>!]/.test(v);
const isKeyPath = (v: string): boolean => (v.startsWith('/') || /^[A-Za-z]:\\/.test(v)) && !v.startsWith('-');

interface Form {
  kind: Kind;
  name: string;
  distro: string;
  host: string;
  port: string;
  user: string;
  keyFile: string;
  os: 'linux' | 'windows';
  workdir: string;
  container: string;
  context: string;
}

const EMPTY: Form = { kind: 'ssh', name: '', distro: '', host: '', port: '22', user: '', keyFile: '', os: 'linux', workdir: '', container: '', context: '' };

/** The draft to send, or the first field that is not right yet. */
export function draftOf(f: Form): { draft: MachineDraft } | { bad: MessageKey } {
  const name = f.name.trim();
  if (name.length === 0 || name.length > 40) return { bad: 'machineBadName' };
  if (f.kind === 'wsl') return WSL_DISTRO.test(f.distro) ? { draft: { kind: 'wsl', name, distro: f.distro } } : { bad: 'machineBadDistro' };
  if (f.kind === 'docker') {
    const context = f.context.trim();
    if (!DOCKER_NAME.test(f.container.trim())) return { bad: 'machineBadContainer' };
    if (context.length > 0 && !DOCKER_NAME.test(context)) return { bad: 'machineBadContext' };
    if (!isAbsolutePosix(f.workdir.trim())) return { bad: 'machineBadFolder' };
    return { draft: { kind: 'docker', name, container: f.container.trim(), context: context.length > 0 ? context : null, workdir: f.workdir.trim() } };
  }
  const host = f.host.trim();
  const port = Number(f.port);
  const keyFile = f.keyFile.trim();
  const workdir = f.workdir.trim();
  if (!SSH_HOST.test(host)) return { bad: 'machineBadHost' };
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return { bad: 'machineBadPort' };
  if (!SSH_USER.test(f.user.trim())) return { bad: 'machineBadUser' };
  if (keyFile.length > 0 && !isKeyPath(keyFile)) return { bad: 'machineBadKeyFile' };
  if (!(f.os === 'linux' ? isAbsolutePosix(workdir) : isAbsoluteWindows(workdir))) return { bad: 'machineBadFolder' };
  return { draft: { kind: 'ssh', name, host, port, user: f.user.trim(), keyFile: keyFile.length > 0 ? keyFile : null, os: f.os, workdir } };
}

function CheckLine({ check }: { check: MachineCheckView }) {
  const t = useT();
  if (!check.reachable) {
    return (
      <p className="connections-error" role="status" data-machine-check="problem">
        {t(PROBLEM_WORDS[check.problem ?? 'unknown'])}
      </p>
    );
  }
  return (
    <p className="sand small" role="status" data-machine-check="ok">
      {check.clis.length === 0 ? t('machineCheckNoClis') : `${t('machineCheckClis')} `}
      {check.clis.length > 0 && <span dir="ltr">{check.clis.join(', ')}</span>}
    </p>
  );
}

export function MachinesSection({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const titleId = useId();
  const formId = useId();
  const errorId = useId();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [checks, setChecks] = useState<Record<string, MachineCheckView | 'checking'>>({});
  const [form, setForm] = useState<Form>(EMPTY);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ key: MessageKey; problem: boolean } | null>(null);
  const [distros, setDistros] = useState<{ available: boolean; distros: string[] } | null>(null);
  const alive = useRef(true);

  const reload = () =>
    void listMachines(bridge).then((r) => {
      if (alive.current) setLoad(r.ok ? { status: 'ready', machines: r.value } : { status: 'error' });
    });

  useEffect(() => {
    alive.current = true;
    reload();
    void wslDistros(bridge).then((r) => {
      if (alive.current && r.ok) setDistros(r.value);
    });
    return () => {
      alive.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge]);

  if (load.status === 'loading') {
    return (
      <section className="phone" aria-label={t('machineTitle')}>
        <p className="sr-only">{t('machineLoading')}</p>
        <Skeleton variant="list" />
      </section>
    );
  }
  if (load.status === 'error') {
    return (
      <section className="phone" aria-label={t('machineTitle')}>
        <div className="catalogue-sync">
          <p className="sand small">{t('machineLoadFailed')}</p>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              setLoad({ status: 'loading' });
              reload();
            }}
          >
            {t('connRetry')}
          </button>
        </div>
      </section>
    );
  }

  const check = async (id: string) => {
    setChecks((c) => ({ ...c, [id]: 'checking' }));
    const r = await checkMachine(bridge, id);
    if (!alive.current) return;
    setChecks((c) => ({ ...c, [id]: r.ok ? r.value : { machineId: id, reachable: false, os: null, clis: [], problem: 'unknown' } }));
  };

  const remove = async (id: string) => {
    setBusy(true);
    const r = await removeMachine(bridge, id);
    if (!alive.current) return;
    setBusy(false);
    if (!r.ok) {
      setNotice({ key: 'machineRemoveFailed', problem: true });
      return;
    }
    setLoad({ status: 'ready', machines: r.value });
    setNotice({ key: 'machineRemoved', problem: false });
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const made = draftOf(form);
    if ('bad' in made) {
      setNotice({ key: made.bad, problem: true });
      return;
    }
    setBusy(true);
    const r = await addMachine(bridge, made.draft);
    if (!alive.current) return;
    setBusy(false);
    if (!r.ok) {
      setNotice({ key: ADD_ERRORS[r.code] ?? 'machineAddFailed', problem: true });
      return;
    }
    setLoad({ status: 'ready', machines: [...load.machines, r.value] });
    setForm(EMPTY);
    setAdding(false);
    setNotice({ key: 'machineAdded', problem: false });
    void check(r.value.id);
  };

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));
  const field = (key: 'name' | 'host' | 'port' | 'user' | 'keyFile' | 'workdir' | 'container' | 'context', label: MessageKey, hint?: MessageKey, ltr = true) => (
    <div className="machine-field">
      <label htmlFor={`${formId}-${key}`} className="field-label">
        {t(label)}
      </label>
      <input
        id={`${formId}-${key}`}
        className="bot-input"
        dir={ltr ? 'ltr' : 'auto'}
        value={form[key]}
        spellCheck={false}
        autoComplete="off"
        inputMode={key === 'port' ? 'numeric' : undefined}
        maxLength={key === 'name' ? 40 : 260}
        aria-describedby={hint ? `${formId}-${key}-hint` : undefined}
        onChange={(ev) => set(key, ev.target.value)}
      />
      {hint && (
        <span id={`${formId}-${key}-hint`} className="field-hint">
          {t(hint)}
        </span>
      )}
    </div>
  );

  const rows: { id: string; name: string; kind: MessageKey; where: string | null; removable: boolean }[] = [
    { id: 'local', name: t('machineThisPc'), kind: 'machineKindLocal', where: null, removable: false },
    ...load.machines.map((m) => ({ id: m.id, name: m.name, kind: KIND_WORDS[m.kind], where: where(m), removable: true })),
  ];

  return (
    <section className="phone machines" aria-labelledby={titleId}>
      <div className="catalogue-head">
        <h3 id={titleId} className="catalogue-title">
          {t('machineTitle')}
        </h3>
        <p className="sand small">{t('machineIntro')}</p>
        <p className="sand small">{t('machineSignInThere')}</p>
      </div>
      <ul className="machine-list">
        {rows.map((row) => {
          const c = checks[row.id];
          return (
            <li key={row.id} className="machine-row" data-machine={row.id}>
              <div className="machine-row-words">
                <span className="machine-name">{row.name}</span>
                <span className="sand small">
                  {t(row.kind)}
                  {row.where !== null && (
                    <>
                      {' · '}
                      <span dir="ltr">{row.where}</span>
                    </>
                  )}
                </span>
              </div>
              <div className="phone-topic-row">
                <button type="button" className="btn btn-ghost btn-small" disabled={c === 'checking'} onClick={() => void check(row.id)}>
                  {c === 'checking' ? t('machineChecking') : t('machineCheck')}
                </button>
                {row.removable && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    disabled={busy}
                    aria-label={`${t('machineRemove')} ${row.name}`}
                    onClick={() => void remove(row.id)}
                  >
                    {t('machineRemove')}
                  </button>
                )}
              </div>
              {c !== undefined && c !== 'checking' && <CheckLine check={c} />}
            </li>
          );
        })}
      </ul>

      {!adding ? (
        <div className="phone-topic-row">
          <button type="button" className="btn btn-ghost" onClick={() => setAdding(true)}>
            {t('machineAdd')}
          </button>
        </div>
      ) : (
        <form id={formId} className="machine-form" onSubmit={(e) => void submit(e)} aria-describedby={notice?.problem ? errorId : undefined}>
          <fieldset className="bot-field">
            <legend className="field-label">{t('machineKind')}</legend>
            <div className="chip-row">
              {(['ssh', 'wsl', 'docker'] as const).map((k) => (
                <label key={k} className="memory-check">
                  <input type="radio" name={`${formId}-kind`} checked={form.kind === k} onChange={() => set('kind', k)} />
                  <span>{t(KIND_WORDS[k])}</span>
                </label>
              ))}
            </div>
          </fieldset>
          {field('name', 'machineName', undefined, false)}
          {form.kind === 'wsl' && (
            <div className="machine-field">
              <label htmlFor={`${formId}-distro`} className="field-label">
                {t('machineDistro')}
              </label>
              {distros !== null && distros.distros.length > 0 ? (
                <select
                  id={`${formId}-distro`}
                  className="bot-input"
                  dir="ltr"
                  value={form.distro}
                  aria-describedby={`${formId}-distro-hint`}
                  onChange={(ev) => set('distro', ev.target.value)}
                >
                  <option value="">{t('machineDistroPick')}</option>
                  {distros.distros.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id={`${formId}-distro`}
                  className="bot-input"
                  dir="ltr"
                  value={form.distro}
                  maxLength={64}
                  spellCheck={false}
                  aria-describedby={`${formId}-distro-hint`}
                  onChange={(ev) => set('distro', ev.target.value)}
                />
              )}
              <span id={`${formId}-distro-hint`} className="field-hint">
                {t(distros?.available === false ? 'machineWslMissing' : 'machineHelpWsl')}
              </span>
            </div>
          )}
          {form.kind === 'ssh' && (
            <>
              {field('host', 'machineHost')}
              {field('port', 'machinePort')}
              {field('user', 'machineUser')}
              <fieldset className="bot-field">
                <legend className="field-label">{t('machineOs')}</legend>
                <div className="chip-row">
                  {(['linux', 'windows'] as const).map((os) => (
                    <label key={os} className="memory-check">
                      <input type="radio" name={`${formId}-os`} checked={form.os === os} onChange={() => set('os', os)} />
                      <span>{t(os === 'linux' ? 'machineOsLinux' : 'machineOsWindows')}</span>
                    </label>
                  ))}
                </div>
                {form.os === 'windows' && <p className="field-hint">{t('machineWindowsServerLater')}</p>}
              </fieldset>
              {field('keyFile', 'machineKeyFile', 'machineKeyFileHint')}
              {field('workdir', 'machineFolder', 'machineFolderHintSsh')}
              <details className="machine-help">
                <summary>{t('machineHelpSshTitle')}</summary>
                <ol className="sand small">
                  <li>{t('machineHelpSsh1')}</li>
                  <li>{t('machineHelpSsh2')}</li>
                  <li>{t('machineHelpSsh3')}</li>
                  <li>{t('machineHelpSsh4')}</li>
                </ol>
              </details>
            </>
          )}
          {form.kind === 'docker' && (
            <>
              {field('container', 'machineContainer', 'machineHelpDocker')}
              {field('context', 'machineContext', 'machineContextHint')}
              {field('workdir', 'machineFolder', 'machineFolderHintDocker')}
            </>
          )}
          <div className="phone-topic-row">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {t('machineSave')}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setAdding(false);
                setForm(EMPTY);
                setNotice(null);
              }}
            >
              {t('machineCancel')}
            </button>
          </div>
        </form>
      )}
      {notice !== null && (
        <p id={errorId} className={notice.problem ? 'connections-error' : 'sand small'} role={notice.problem ? 'alert' : 'status'}>
          {t(notice.key)}
        </p>
      )}
    </section>
  );
}
