import { useId, useState, type MouseEvent } from 'react';
import { useT, type MessageKey } from '../i18n';
import type { EngineDetectResult, EngineInfo } from './detect';

export type ConnectStatus =
  | { kind: 'checking' }
  | { kind: 'error' }
  | { kind: 'detected'; result: EngineDetectResult };

interface EngineConnectProps {
  engine: EngineInfo;
  status: ConnectStatus;
  onRecheck: () => void;
  /**
   * Opens the install page through a preload hook, when there is one. Resolves false when it
   * could not; the card then shows the address to copy. Without it the link is a plain
   * target=_blank link, which main's window-open handler sends to the default browser.
   */
  onOpenInstall?: (() => Promise<boolean>) | undefined;
  /**
   * Writes text to the clipboard through the preload's copyText. Resolves false when it could
   * not; the card then says to copy by hand. navigator.clipboard is never used: Electron's
   * session denies it. Without the hook, Copy shows the copy-by-hand line.
   */
  onCopy?: ((text: string) => Promise<boolean>) | undefined;
  /**
   * Dec 17 tidy-up: on the main screen, "installed but not signed in" is a slim one-line banner
   * with the steps folded, so it never pushes a waiting approval card out of view.
   */
  slim?: boolean | undefined;
}

/**
 * Connect screen card for one engine (P1-F4a). Sign-in always happens in the vendor's own CLI:
 * this card shows the command to type and never has a password or token field.
 */
export function EngineConnect({ engine, status, onRecheck, onOpenInstall, onCopy, slim }: EngineConnectProps) {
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
    <section
      className="card engine-connect"
      data-tone={tone}
      data-slim={(slim && status.kind === 'detected' && status.result.state === 'signed_out') || undefined}
      aria-labelledby={titleId}
    >
      <h3 id={titleId} className="engine-name">
        <span lang="en" dir="ltr">
          {engine.name}
        </span>
      </h3>
      <EngineBody engine={engine} status={status} onRecheck={onRecheck} onOpenInstall={onOpenInstall} onCopy={onCopy} slim={slim} />
    </section>
  );
}

function EngineBody({ engine, status, onRecheck, onOpenInstall, onCopy, slim }: EngineConnectProps) {
  const t = useT();
  const [openFailed, setOpenFailed] = useState(false);
  const onInstallClick = onOpenInstall
    ? (event: MouseEvent<HTMLAnchorElement>) => {
        // The preload hook opens the browser, so the link itself opens no window.
        event.preventDefault();
        void onOpenInstall().then((opened) => setOpenFailed(!opened));
      }
    : undefined;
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
            <a
              className="btn btn-primary engine-link"
              href={engine.installUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={onInstallClick}
            >
              {t('engineInstall')}
            </a>
            {recheck}
          </div>
          {openFailed && (
            <div role="alert" className="engine-open-failed">
              <p className="sand">{t('engineOpenFailed')}</p>
              <CopyCommand command={engine.installUrl} onCopy={onCopy} copyLabel="engineCopyLink" done="engineLinkCopied" failed="engineLinkCopyFailed" />
            </div>
          )}
        </>
      );
    case 'signed_out':
      if (slim) {
        return (
          <>
            <p className="engine-state">{t('engineSignedOut')}</p>
            {recheck}
            <details className="engine-how">
              <summary>{t('engineHowSignIn')}</summary>
              <ol className="engine-steps">
                <li>{t('engineStepOpenTerminal')}</li>
                <li>
                  {t('engineStepRunCommand')}
                  <CopyCommand command={engine.signInCommand} onCopy={onCopy} />
                </li>
                <li>{t('engineStepSignIn')}</li>
              </ol>
              <p className="muted small">{t('engineNoPassword')}</p>
            </details>
          </>
        );
      }
      return (
        <>
          <p className="engine-state">{t('engineSignedOut')}</p>
          <ol className="engine-steps">
            <li>{t('engineStepOpenTerminal')}</li>
            <li>
              {t('engineStepRunCommand')}
              <CopyCommand command={engine.signInCommand} onCopy={onCopy} />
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
          <CopyCommand command={engine.updateCommand} onCopy={onCopy} />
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

interface CopyCommandProps {
  command: string;
  copyLabel?: MessageKey;
  done?: MessageKey;
  failed?: MessageKey;
  onCopy?: ((text: string) => Promise<boolean>) | undefined;
}

function CopyCommand({
  command,
  onCopy: copyText,
  copyLabel = 'engineCopy',
  done = 'engineCopied',
  failed = 'engineCopyFailed',
}: CopyCommandProps) {
  const t = useT();
  const statusId = useId();
  const [copy, setCopy] = useState<'idle' | 'done' | 'failed'>('idle');

  const onCopy = () => {
    if (!copyText) {
      setCopy('failed');
      return;
    }
    void copyText(command).then(
      (ok) => setCopy(ok === true ? 'done' : 'failed'),
      () => setCopy('failed'),
    );
  };

  return (
    <div className="engine-command">
      <code dir="ltr" lang="en">
        {command}
      </code>
      <button type="button" className="btn btn-ghost" aria-describedby={statusId} onClick={onCopy}>
        {t(copyLabel)}
      </button>
      <span id={statusId} role="status" className="muted small engine-copy-status">
        {copy === 'done' ? t(done) : copy === 'failed' ? t(failed) : null}
      </span>
    </div>
  );
}
