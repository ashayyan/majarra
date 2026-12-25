import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { engineName } from '../bots/engineNames';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { LoadError } from '../states/Blocks';
import { Sheet } from '../states/Sheet';
import { Skeleton } from '../states/Skeleton';
import { findTool, signInToTool, startTool, type InstallableTool, type InstallProblem, type ToolAction, type ToolId } from './installTools';
import '../research/models.css';

export interface ToolInstallProps {
  bridge: MajarraBridge;
  engine: ToolId;
  action: ToolAction;
  /** It finished: look for the tool again. */
  onDone: () => void;
  /** The one thing to do where it stands, so its button is the filled one. */
  main?: boolean;
}

/** Installs or updates a tool from here, after the person read the line it runs. */
export function ToolInstall({ main = false, ...props }: ToolInstallProps) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const name = engineName(props.engine);
  const word = t(props.action === 'install' ? 'modelInstall' : 'modelUpdate');
  return (
    <>
      <button type="button" className={main ? 'btn btn-primary btn-small' : 'btn btn-small'} aria-label={fillTemplate(t('actionNamed'), { action: word, name })} onClick={() => setOpen(true)}>
        {word}
      </button>
      {open && <InstallSheet {...props} name={name} word={word} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Where the person gets what a line needs. */
const NEEDS = {
  node: { before: 'modelInstallNeedsNode', missing: 'modelInstallNoNode', name: 'Node.js', page: 'https://nodejs.org/' },
  winget: { before: 'modelInstallNeedsWinget', missing: 'modelInstallNoWinget', name: 'App Installer', page: 'https://apps.microsoft.com/detail/9nblggh4nns1' },
} as const;

const PROBLEM: Readonly<Record<InstallProblem | 'sign_in_window' | 'sign_in', MessageKey>> = {
  changed: 'modelInstallChanged',
  not_offered: 'modelInstallNotOffered',
  running: 'modelInstallBusy',
  no_terminal: 'modelInstallNoWindow',
  needs_missing: 'modelInstallFailed',
  failed: 'modelInstallFailed',
  sign_in_window: 'accSignInNoTerminal',
  sign_in: 'accSignInFailed',
};

/** How often it looks whether the other window has finished. */
const LOOK_MS = 4000;

type Step = 'read' | 'running' | 'installed' | 'signing_in';

function InstallSheet({ bridge, engine, action, onDone, name, word, onClose }: Omit<ToolInstallProps, 'main'> & { name: string; word: string; onClose: () => void }) {
  const t = useT();
  /** undefined: not known yet; null: it could not be read. */
  const [tool, setTool] = useState<InstallableTool | null>();
  const [step, setStep] = useState<Step>('read');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<keyof typeof PROBLEM | null>(null);
  const [looked, setLooked] = useState(false);
  const next = useRef<HTMLButtonElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    void findTool(bridge, engine).then((now) => alive.current && setTool(now));
    return () => void (alive.current = false);
  }, [bridge, engine]);

  const line = action === 'install' ? tool?.line : tool?.updateLine;
  const ready = step === 'read' && Boolean(line);
  // Each step puts the keyboard on what it asks for.
  useLayoutEffect(() => {
    if (ready || step !== 'read') next.current?.focus();
  }, [ready, step]);

  const start = async () => {
    if (busy || !line) return;
    setBusy(true);
    setProblem(null);
    const said = await startTool(bridge, { id: engine, action, line });
    // Nothing ran, and the table is no longer the one that was read.
    const now = said === 'changed' || said === 'not_offered' ? await findTool(bridge, engine) : tool;
    if (!alive.current) return;
    setBusy(false);
    setTool(now);
    setProblem(said);
    if (said === null) setStep('running');
  };

  const look = async (asked: boolean) => {
    const now = await findTool(bridge, engine);
    if (!alive.current) return;
    if (now?.state === 'installed') setStep((was) => (was === 'running' ? 'installed' : was));
    else if (asked) setLooked(true);
  };
  const lookAgain = useEffectEvent(() => void look(false));
  // An update is of a tool that is there already, so only the person can say that it is done.
  const watching = step === 'running' && action === 'install';
  useEffect(() => {
    if (!watching) return undefined;
    const again = () => lookAgain();
    const timer = setInterval(again, LOOK_MS);
    window.addEventListener('focus', again);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', again);
    };
  }, [watching]);

  const signIn = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const said = await signInToTool(bridge, engine);
    if (!alive.current) return;
    setBusy(false);
    if (said === 'opened') setStep('signing_in');
    else setProblem(said === 'no_terminal' ? 'sign_in_window' : 'sign_in');
  };

  const close = () => {
    onClose();
    if (step !== 'read') onDone();
  };

  const button = (label: string, run: () => void) => (
    <button ref={next} type="button" className="btn btn-primary" aria-disabled={busy} onClick={run}>
      {label}
    </button>
  );
  const other = (label: MessageKey) => (
    <button type="button" className="btn" onClick={close}>
      {t(label)}
    </button>
  );
  const foot: Record<Step, ReactNode> = {
    read: line ? (
      <>
        {button(t(busy ? 'modelInstallOpening' : action === 'install' ? 'modelInstall' : 'modelUpdate'), () => void start())}
        {other('modelInstallCancel')}
      </>
    ) : null,
    running:
      action === 'update' ? (
        button(t('modelUpdateDone'), close)
      ) : (
        <>
          {button(t('modelCheckNow'), () => void look(true))}
          {other('modelInstallClose')}
        </>
      ),
    installed: (
      <>
        {button(t('accSignIn'), () => void signIn())}
        {other('modelInstallLater')}
      </>
    ),
    signing_in: button(t('modelInstallDone'), close),
  };

  const page = tool && (
    <a className="model-link" href={tool.page} target="_blank" rel="noreferrer noopener">
      {tool.page.replace(/^https:\/\//, '')}
      <LineIcon name="external" size={14} />
    </a>
  );
  const needs = tool?.needs ? NEEDS[tool.needs] : null;

  const read = (now: InstallableTool) =>
    line ? (
      <>
        <p>{t('modelInstallWindow')}</p>
        <div className="install-line">
          <p className="field-label">{t('modelInstallLine')}</p>
          <code>{line}</code>
        </div>
        {needs && <p>{t(needs.before)}</p>}
        <p className="install-page">
          {fillTemplate(t('modelInstallPage'), { name: now.name })} {page}
        </p>
      </>
    ) : (
      <>
        <p>{fillTemplate(t('modelInstallPageOnly'), { name: now.name })}</p>
        <p className="install-page">{page}</p>
      </>
    );

  return (
    <Sheet title={fillTemplate(t('modelInstallTitle'), { action: word, name })} onClose={close} foot={foot[step] && <div className="model-row">{foot[step]}</div>}>
      <div className="model-dialog">
        {step === 'read' &&
          (tool === undefined ? (
            <Skeleton variant="list" />
          ) : tool === null ? (
            <LoadError
              onRetry={() => {
                setTool(undefined);
                void findTool(bridge, engine).then((now) => alive.current && setTool(now));
              }}
            >
              {t('modelInstallLoadFailed')}
            </LoadError>
          ) : (
            read(tool)
          ))}
        {step === 'running' && (
          <div role="status" className="model-dialog">
            <p>{t(action === 'install' ? 'modelInstallRunning' : 'modelUpdateRunning')}</p>
            {looked && <p>{fillTemplate(t('modelInstallNotYet'), { name })}</p>}
          </div>
        )}
        {step === 'installed' && (
          <div role="status" className="model-dialog">
            <p className="install-there">
              <LineIcon name="check" size={16} />
              {fillTemplate(t('modelInstalled'), { name })}
            </p>
            <p>{fillTemplate(t('modelInstallSignIn'), { name })}</p>
          </div>
        )}
        {step === 'signing_in' && <p role="status">{fillTemplate(t('modelSignInOpened'), { name })}</p>}
        {problem && (
          <div className="connections-error" role="alert">
            {problem === 'needs_missing' && needs ? (
              <>
                {t(needs.missing)}{' '}
                <a className="model-link" href={needs.page} target="_blank" rel="noreferrer noopener">
                  {needs.name}
                  <LineIcon name="external" size={14} />
                </a>
              </>
            ) : (
              fillTemplate(t(PROBLEM[problem]), { name })
            )}
          </div>
        )}
      </div>
    </Sheet>
  );
}
