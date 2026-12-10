import { useId, useState } from 'react';
import { useT } from '../i18n';
import type { EngineDetectResult, EngineInfo } from './detect';

export type ConnectStatus =
  | { kind: 'checking' }
  | { kind: 'error' }
  | { kind: 'detected'; result: EngineDetectResult };

interface EngineConnectProps {
  engine: EngineInfo;
  status: ConnectStatus;
  onRecheck: () => void;
}

/**
 * Connect screen card for one engine (P1-F4a). Sign-in always happens in the vendor's own CLI:
 * this card shows the command to type and never has a password or token field.
 */
export function EngineConnect({ engine, status, onRecheck }: EngineConnectProps) {
  const titleId = useId();
  const tone =
    status.kind === 'detected'
      ? status.result.state === 'ready'
        ? 'ok'
        : status.result.state === 'unsupported_version'
          ? 'warn'
          : 'todo'
      : status.kind === 'error'
        ? 'warn'
        : 'idle';

  return (
    <section className="card engine-connect" data-tone={tone} aria-labelledby={titleId}>
      <h3 id={titleId} className="engine-name">
        <span lang="en" dir="ltr">
          {engine.name}
        </span>
      </h3>
      <EngineBody engine={engine} status={status} onRecheck={onRecheck} />
    </section>
  );
}

function EngineBody({ engine, status, onRecheck }: EngineConnectProps) {
  const t = useT();
  const recheck = (
    <button type="button" className="btn btn-ghost" onClick={onRecheck}>
      {t('engineRecheck')}
    </button>
  );

  if (status.kind === 'checking') {
    return (
      <p role="status" className="engine-state">
        {t('engineChecking')}
      </p>
    );
  }
  if (status.kind === 'error') {
    return (
      <>
        <p role="alert" className="engine-state">
          {t('engineCheckFailed')}
        </p>
        <div className="engine-actions">{recheck}</div>
      </>
    );
  }

  const { state, version } = status.result;
  switch (state) {
    case 'ready':
      return (
        <>
          <p className="engine-state">{t('engineReady')}</p>
          {version && <Version version={version} />}
        </>
      );
    case 'not_installed':
      return (
        <>
          <p className="engine-state">{t('engineNotInstalled')}</p>
          <p className="sand">{t('engineNotInstalledHint')}</p>
          <div className="engine-actions">
            <a className="btn btn-primary engine-link" href={engine.installUrl} target="_blank" rel="noopener noreferrer">
              {t('engineInstall')}
            </a>
            {recheck}
          </div>
        </>
      );
    case 'signed_out':
      return (
        <>
          <p className="engine-state">{t('engineSignedOut')}</p>
          <ol className="engine-steps">
            <li>{t('engineStepOpenTerminal')}</li>
            <li>
              {t('engineStepRunCommand')}
              <CopyCommand command={engine.signInCommand} />
            </li>
            <li>{t('engineStepSignIn')}</li>
          </ol>
          <p className="muted small">{t('engineNoPassword')}</p>
          <div className="engine-actions">{recheck}</div>
        </>
      );
    case 'unsupported_version':
      return (
        <>
          <p className="engine-state">{t('engineOldVersion')}</p>
          <Version version={version} />
          <p className="sand">{t('engineUpdateHint')}</p>
          <CopyCommand command={engine.updateCommand} />
          <div className="engine-actions">{recheck}</div>
        </>
      );
  }
}

function Version({ version }: { version?: string | undefined }) {
  const t = useT();
  return (
    <dl className="engine-version">
      <dt>{t('engineVersion')}</dt>
      <dd>
        {version ? (
          <bdi className="num-small" dir="ltr">
            {version}
          </bdi>
        ) : (
          t('engineVersionUnknown')
        )}
      </dd>
    </dl>
  );
}

function CopyCommand({ command }: { command: string }) {
  const t = useT();
  const statusId = useId();
  const [copy, setCopy] = useState<'idle' | 'done' | 'failed'>('idle');

  const onCopy = () => {
    void navigator.clipboard.writeText(command).then(
      () => setCopy('done'),
      () => setCopy('failed'),
    );
  };

  return (
    <div className="engine-command">
      <code dir="ltr" lang="en">
        {command}
      </code>
      <button type="button" className="btn btn-ghost" aria-describedby={statusId} onClick={onCopy}>
        {t('engineCopy')}
      </button>
      <span id={statusId} role="status" className="muted small engine-copy-status">
        {copy === 'done' ? t('engineCopied') : copy === 'failed' ? t('engineCopyFailed') : null}
      </span>
    </div>
  );
}
