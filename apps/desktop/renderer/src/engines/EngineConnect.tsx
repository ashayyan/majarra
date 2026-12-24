import { Fragment, useId, useState, type MouseEvent } from 'react';
import { AccountLogo } from '../accounts/AccountLogo';
import type { MajarraBridge } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { RESEARCH_READY } from '../research/ready';
import type { EngineDetectResult, EngineInfo } from './detect';
import { ToolInstall } from './ToolInstall';

export type ConnectStatus =
  | { kind: 'checking' }
  | { kind: 'error' }
  | { kind: 'detected'; result: EngineDetectResult };

interface EngineConnectProps {
  /** Installs and updates the tool from here. Left out where there is no app to do it. */
  bridge?: MajarraBridge | undefined;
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
   * On the main screen this is a strip above the chat: raised, and with the sign-in steps folded,
   * so it never pushes a waiting approval out of view. In the welcome it lies on the page.
   */
  slim?: boolean | undefined;
}

/**
 * One engine's way in (P1-F4a): its name, how it stands, and what to press, then only what that
 * state needs. Sign-in always happens in the vendor's own CLI: this shows the command to type and
 * never has a password or token field.
 */
export function EngineConnect({ bridge, engine, status, onRecheck, onOpenInstall, onCopy, slim }: EngineConnectProps) {
  const t = useT();
  // The strip stands on its own page, right under its name; the card is inside a step of the welcome.
  const Heading = slim ? 'h2' : 'h3';
  const titleId = useId();
  const [openFailed, setOpenFailed] = useState(false);
  const found = status.kind === 'detected' ? status.result : null;
  const state = found?.state;
  const ready = state === 'ready';
  const version = found?.version;

  const onInstallClick = onOpenInstall
    ? (event: MouseEvent<HTMLAnchorElement>) => {
        // The preload hook opens the browser, so the link itself opens no window.
        event.preventDefault();
        void onOpenInstall().then((opened) => setOpenFailed(!opened));
      }
    : undefined;

  return (
    <section className="engine-connect" data-state={state ?? status.kind} data-slim={slim || undefined} aria-labelledby={titleId}>
      <div className="engine-top">
        <AccountLogo engine={engine.id} />
        <div className="engine-words">
          <Heading id={titleId} className="engine-name">
            {engine.name}
          </Heading>
          <p className="engine-state" role={status.kind === 'checking' ? 'status' : status.kind === 'error' ? 'alert' : undefined}>
            {t(state ? STATE_WORDS[state] : status.kind === 'error' ? 'engineCheckFailed' : 'engineChecking')}
          </p>
          {(state === 'unsupported_version' || (ready && version)) && <Version version={version} />}
        </div>
        {status.kind !== 'checking' && !ready && (
          <div className="engine-actions">
            {state === 'not_installed' && (
              <a className="btn btn-primary btn-small engine-link" href={engine.installUrl} target="_blank" rel="noopener noreferrer" onClick={onInstallClick}>
                {t('engineInstall')}
              </a>
            )}
            <button type="button" className="btn btn-small" onClick={onRecheck}>
              {t('engineRecheck')}
            </button>
          </div>
        )}
      </div>
      {state === 'not_installed' &&
        (openFailed ? (
          <div role="alert" className="engine-more">
            <p>{t('engineOpenFailed')}</p>
            <CopyCommand command={engine.installUrl} onCopy={onCopy} copyLabel="engineCopyLink" done="engineLinkCopied" failed="engineLinkCopyFailed" />
          </div>
        ) : (
          <p className="engine-more">{t('engineNotInstalledHint')}</p>
        ))}
      {RESEARCH_READY && bridge && (state === 'not_installed' || state === 'unsupported_version') && (
        <ToolInstall bridge={bridge} engine={engine.id} action={state === 'not_installed' ? 'install' : 'update'} onDone={onRecheck} />
      )}
      {state === 'signed_out' &&
        (slim ? (
          <details className="engine-more engine-how">
            <summary>
              <LineIcon name="chevron" size={14} className="setup-fold-mark" />
              {t('engineHowSignIn')}
            </summary>
            <SignInSteps engine={engine} onCopy={onCopy} />
          </details>
        ) : (
          <div className="engine-more">
            <SignInSteps engine={engine} onCopy={onCopy} />
          </div>
        ))}
      {state === 'unsupported_version' && (
        <div className="engine-more">
          <p>{t('engineUpdateHint')}</p>
          <CopyCommand command={engine.updateCommand} onCopy={onCopy} />
        </div>
      )}
    </section>
  );
}

const STATE_WORDS = {
  ready: 'engineReady',
  not_installed: 'engineNotInstalled',
  signed_out: 'engineSignedOut',
  unsupported_version: 'engineOldVersion',
} as const satisfies Record<EngineDetectResult['state'], MessageKey>;

function SignInSteps({ engine, onCopy }: Pick<EngineConnectProps, 'engine' | 'onCopy'>) {
  const t = useT();
  return (
    <>
      <ol className="engine-steps">
        <li>{t('engineStepOpenTerminal')}</li>
        <li>
          {t('engineStepRunCommand')}
          <CopyCommand command={engine.signInCommand} onCopy={onCopy} />
        </li>
        <li>{t('engineStepSignIn')}</li>
      </ol>
      <p className="field-hint">{t('engineNoPassword')}</p>
    </>
  );
}

function Version({ version }: { version?: string | undefined }) {
  const t = useT();
  return (
    <dl className="engine-version">
      <dt>{t('engineVersion')}</dt>
      <dd>{version ? <bdi dir="ltr">{version}</bdi> : t('engineVersionUnknown')}</dd>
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

/** A command to copy: it wraps between words and after a slash, never inside a file's name. */
export function CopyCommand({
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
      <div className="engine-command-line">
        <code>
          {command.split(/(?<=[^/]\/)(?=[^/])|(?<=\/\/)/).map((part, i) => (
            <Fragment key={i}>
              {i > 0 && <wbr />}
              {part.split(/(\S*\w-\w\S*)/).map((word, j) =>
                // A name with a hyphen in it stays on one line: split there, it reads as two.
                j % 2 === 1 ? (
                  <span key={j} className="engine-command-word">
                    {word}
                  </span>
                ) : (
                  word
                ),
              )}
            </Fragment>
          ))}
        </code>
        <button type="button" className="btn btn-small btn-quiet" aria-describedby={statusId} onClick={onCopy}>
          {t(copyLabel)}
        </button>
      </div>
      <span id={statusId} role="status" className="field-hint engine-copy-status">
        {copy === 'done' ? t(done) : copy === 'failed' ? t(failed) : null}
      </span>
    </div>
  );
}
