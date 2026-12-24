import { Fragment, useEffect, useId, useRef, useState } from 'react';
import { AccountLogo } from '../accounts/AccountLogo';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import type { EngineDetectResult, EngineInfo } from './detect';
import { signInToTool } from './installTools';
import { ToolInstall } from './ToolInstall';

export type ConnectStatus =
  | { kind: 'checking' }
  | { kind: 'error' }
  | { kind: 'detected'; result: EngineDetectResult };

interface EngineConnectProps {
  bridge: MajarraBridge;
  engine: EngineInfo;
  status: ConnectStatus;
  onRecheck: () => void;
  /**
   * Writes text to the clipboard through the preload's copyText. Resolves false when it could
   * not; the card then says to copy by hand. navigator.clipboard is never used: Electron's
   * session denies it. Without the hook, Copy shows the copy-by-hand line.
   */
  onCopy?: ((text: string) => Promise<boolean>) | undefined;
  /** On the main screen this is a raised strip above the chat. In the welcome it lies on the page. */
  slim?: boolean | undefined;
}

/**
 * One engine's way in (P1-F4a): its name, how it stands, and what to press: install, update or
 * sign in. Sign-in always happens in the vendor's own CLI, in a window main opens; the command to
 * type by hand shows only when that window could not be opened. Never a password or token field.
 */
export function EngineConnect({ bridge, engine, status, onRecheck, onCopy, slim }: EngineConnectProps) {
  const t = useT();
  // The strip stands on its own page, right under its name; the card is inside a step of the welcome.
  const Heading = slim ? 'h2' : 'h3';
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [signIn, setSignIn] = useState<'idle' | 'opening' | 'opened' | 'no_terminal' | 'failed'>('idle');
  const found = status.kind === 'detected' ? status.result : null;
  const state = found?.state;
  const ready = state === 'ready';
  const version = found?.version;
  const signedOut = state === 'signed_out';
  const byHand = signedOut && (signIn === 'no_terminal' || signIn === 'failed');

  // The buttons step aside while it checks: a keyboard that was on one waits on the name.
  const wasChecking = useRef(status.kind === 'checking');
  useEffect(() => {
    const checking = status.kind === 'checking';
    if (checking && !wasChecking.current && (document.activeElement ?? document.body) === document.body) heading.current?.focus();
    wasChecking.current = checking;
  }, [status.kind]);

  // They sign in in another window. Coming back is when to look, once: after that they can press Check again.
  useEffect(() => {
    if (signIn !== 'opened') return undefined;
    window.addEventListener('focus', onRecheck, { once: true });
    return () => window.removeEventListener('focus', onRecheck);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signIn]);

  const onSignIn = async () => {
    if (signIn === 'opening') return;
    setSignIn('opening');
    setSignIn(await signInToTool(bridge, engine.id));
  };

  return (
    <section className="engine-connect" data-state={state ?? status.kind} data-slim={slim || undefined} aria-labelledby={titleId}>
      <div className="engine-top">
        <AccountLogo engine={engine.id} />
        <div className="engine-words">
          <Heading ref={heading} id={titleId} className="engine-name" tabIndex={-1}>
            {engine.name}
          </Heading>
          <p className="engine-state" role={status.kind === 'checking' ? 'status' : status.kind === 'error' ? 'alert' : undefined}>
            {t(state ? STATE_WORDS[state] : status.kind === 'error' ? 'engineCheckFailed' : 'engineChecking')}
          </p>
          {(state === 'unsupported_version' || (ready && version)) && <Version version={version} />}
        </div>
        {status.kind !== 'checking' && !ready && (
          <div className="engine-actions">
            {(state === 'not_installed' || state === 'unsupported_version') && (
              <ToolInstall bridge={bridge} engine={engine.id} action={state === 'not_installed' ? 'install' : 'update'} onDone={onRecheck} main />
            )}
            {signedOut && (
              <button
                type="button"
                className="btn btn-primary btn-small"
                aria-disabled={signIn === 'opening'}
                aria-label={fillTemplate(t('actionNamed'), { action: t('accSignIn'), name: engine.name })}
                onClick={() => void onSignIn()}
              >
                {t('accSignIn')}
              </button>
            )}
            <button type="button" className="btn btn-small" onClick={onRecheck}>
              {t('engineRecheck')}
            </button>
          </div>
        )}
      </div>
      {state === 'not_installed' && <p className="engine-more">{t('modelInstallHint')}</p>}
      {signedOut && signIn === 'opened' && (
        <p className="engine-more" role="status">
          {fillTemplate(t('modelSignInOpened'), { name: engine.name })}
        </p>
      )}
      {byHand && (
        <div className="engine-more">
          <p className="connections-error" role="alert">
            {t(signIn === 'failed' ? 'accSignInFailed' : 'accSignInNoTerminal')}
          </p>
          <ol className="engine-steps">
            <li>{t('engineStepOpenTerminal')}</li>
            <li>
              {t('engineStepRunCommand')}
              <CopyCommand command={engine.signInCommand} onCopy={onCopy} />
            </li>
            <li>{t('engineStepSignIn')}</li>
          </ol>
        </div>
      )}
      {signedOut && !slim && <p className="field-hint engine-more">{t('engineNoPassword')}</p>}
    </section>
  );
}

const STATE_WORDS = {
  ready: 'engineReady',
  not_installed: 'engineNotInstalled',
  signed_out: 'engineSignedOut',
  unsupported_version: 'engineOldVersion',
} as const satisfies Record<EngineDetectResult['state'], MessageKey>;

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
  onCopy?: ((text: string) => Promise<boolean>) | undefined;
}

/** A command to copy: it wraps between words and after a slash, never inside a file's name. */
export function CopyCommand({ command, onCopy: copyText }: CopyCommandProps) {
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
          {t('engineCopy')}
        </button>
      </div>
      <span id={statusId} role="status" className="field-hint engine-copy-status">
        {copy === 'done' ? t('engineCopied') : copy === 'failed' ? t('engineCopyFailed') : null}
      </span>
    </div>
  );
}
