import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { listRooms, ONBOARDING_STEPS, type BotSummary, type MajarraBridge, type OnboardingStep, type RoomSummary } from '../bridge';
import { detectEngine } from '../engines/api';
import { EngineConnect, type ConnectStatus } from '../engines/EngineConnect';
import { openInstallVia, useEngineStatus } from '../engines/EngineGate';
import { ENGINES } from '../engines/detect';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { Planet } from '../planets/Planet';
import { useReducedMotion } from '../motion/reducedMotion';
import { OnboardingSky } from './OnboardingSky';
import { roleLine } from './roleLine';

export interface OnboardingProps {
  bridge: MajarraBridge;
  /** The step on screen; the owner saves each move (useOnboarding). */
  step: OnboardingStep;
  onStep: (step: OnboardingStep) => void;
  /** Skipped (after the question) or finished without the composer. */
  onSkip: () => void;
  /** The last step's action: close for good and put `starter` in the composer with the cursor there. */
  onFinish: (starter: string) => void;
  /** Live bots from bot.list; null while unknown. */
  bots: readonly BotSummary[] | null;
  /** Opens the bot editor for this bot, over the welcome. */
  onRename: (bot: BotSummary) => void;
  /** Opens the memory panel, over the welcome. */
  onOpenMemory?: (() => void) | undefined;
  /** Another sheet (bot editor, memory) is open above: the welcome goes inert and keeps its focus to itself. */
  covered?: boolean;
}

const TOTAL = ONBOARDING_STEPS.length;
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), textarea, select, [tabindex]:not([tabindex="-1"])';

const isReady = (status: ConnectStatus) => status.kind === 'detected' && status.result.state === 'ready';

/** First messages to pick from: each one a job the starter team can do right away. */
const STARTERS = ['onbStarter', 'onbStarterCompare', 'onbStarterRead', 'onbStarterOwn'] as const satisfies readonly MessageKey[];

/**
 * Claude Code's sign-in as the welcome shows it. It is asked at the start, so the answer is there when
 * the person reaches the step, and asked again quietly each time they come back to the window from
 * the terminal: the steps they are reading only go once they are signed in.
 */
function useSignIn(bridge: MajarraBridge, watching: boolean) {
  const { status: asked, check } = useEngineStatus(bridge);
  const [signedIn, setSignedIn] = useState<ConnectStatus | null>(null);
  const status = signedIn ?? asked;
  const waiting = watching && !isReady(status);
  useEffect(() => {
    if (!waiting) return undefined;
    let live = true;
    const look = () => {
      void detectEngine(bridge).then((next) => {
        if (live && isReady(next)) setSignedIn(next);
      });
    };
    window.addEventListener('focus', look);
    return () => {
      live = false;
      window.removeEventListener('focus', look);
    };
  }, [bridge, waiting]);
  return { status, check };
}

/**
 * First-run welcome, over the whole window: the words on the start side, the live sky beside them.
 * The sky is the progress: the person alone, then the first bot once a plan is signed in, then the
 * team. Every step can be skipped (Escape asks first), focus lands on each step's heading and Tab
 * stays inside.
 */
export function Onboarding(props: OnboardingProps) {
  const { step, onStep, onSkip, covered = false } = props;
  const t = useT();
  const still = useReducedMotion();
  const ids = { label: useId(), heading: useId(), progress: useId(), ask: useId() };
  const root = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const skipButton = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState(false);
  const [starter, setStarter] = useState<(typeof STARTERS)[number]>('onbStarter');
  const { status, check } = useSignIn(props.bridge, step === 'engine');
  const ready = isReady(status);
  const index = ONBOARDING_STEPS.indexOf(step);

  // Each step starts with its heading focused, so a screen reader reads where you are.
  useLayoutEffect(() => {
    heading.current?.focus();
  }, [step]);

  // The steps to sign in give way to "Connected": focus that was on one of them goes to the heading.
  const wasReady = useRef(ready);
  useLayoutEffect(() => {
    if (ready && !wasReady.current && step === 'engine' && !root.current?.contains(document.activeElement)) heading.current?.focus();
    wasReady.current = ready;
  }, [ready, step]);

  // The question takes focus to Keep going; backing out of it gives focus back to Skip.
  const asked = useRef(false);
  const ask = () => setAsking(true);
  const keepGoing = () => setAsking(false);
  useEffect(() => {
    if (asking) {
      asked.current = true;
      keepButton.current?.focus();
    } else if (asked.current) {
      asked.current = false;
      skipButton.current?.focus();
    }
  }, [asking]);

  const go = (to: number) => {
    const next = ONBOARDING_STEPS[to];
    if (next) {
      // A step change puts focus on its heading, not back on Skip.
      asked.current = false;
      setAsking(false);
      onStep(next);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || covered) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (asking) keepGoing();
      else ask();
      return;
    }
    if (e.key !== 'Tab' || !root.current) return;
    const items = [...root.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.closest('[hidden]'));
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return;
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === heading.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const progress = fillTemplate(t('onbProgress'), { n: String(index + 1), total: String(TOTAL) });
  const toInstall = status.kind === 'detected' && status.result.state === 'not_installed';
  const team = props.bots ?? [];
  const inSky = step === 'meet' ? [] : step === 'engine' ? (ready ? team.slice(0, 1) : []) : team;

  return (
    <div className="onb-layer" inert={covered}>
      <div
        ref={root}
        className="onb"
        role="dialog"
        aria-modal="true"
        aria-labelledby={ids.label}
        data-step={step}
        data-motion={still ? 'still' : 'step'}
        onKeyDown={onKeyDown}
      >
        <OnboardingSky step={step} bots={inSky} still={still} />

        <header className="onb-bar">
          <h1 id={ids.label} className="onb-hello">
            {t('onbLabel')}
          </h1>
          <button ref={skipButton} type="button" className="btn btn-quiet" aria-expanded={asking} onClick={ask}>
            {t('onbSkip')}
          </button>
          {asking && (
            <div className="onb-ask" role="group" aria-labelledby={ids.ask}>
              <p id={ids.ask}>{t('onbSkipAsk')}</p>
              <div className="onb-actions">
                <button ref={keepButton} type="button" className="btn btn-primary" onClick={keepGoing}>
                  {t('onbSkipNo')}
                </button>
                <button type="button" className="btn" onClick={onSkip}>
                  {t('onbSkipYes')}
                </button>
              </div>
            </div>
          )}
        </header>

        <section key={step} className="onb-step" aria-labelledby={ids.heading}>
          <p id={ids.progress} className="onb-progress" aria-live="polite">
            {progress}
          </p>
          <h2 id={ids.heading} ref={heading} tabIndex={-1} className="onb-title" aria-describedby={ids.progress}>
            {t(TITLES[step])}
          </h2>
          {step === 'meet' && <MeetStep />}
          {step === 'engine' && <EngineStep bridge={props.bridge} status={status} ready={ready} onCheck={check} />}
          {step === 'team' && (
            <TeamStep bridge={props.bridge} bots={props.bots} onRename={props.onRename} onOpenMemory={props.onOpenMemory} />
          )}
          {step === 'message' && <MessageStep heading={ids.heading} starter={starter} onStarter={setStarter} />}
          <div className="onb-actions onb-nav">
            {step === 'message' ? (
              <button type="button" className="btn btn-primary" onClick={() => props.onFinish(starter === 'onbStarterOwn' ? '' : t(starter))}>
                {t('onbFinish')}
              </button>
            ) : (
              // While Claude Code is still to install, that button is the filled one.
              <button type="button" className={step === 'engine' && toInstall ? 'btn' : 'btn btn-primary'} onClick={() => go(index + 1)}>
                {t(step === 'meet' ? 'onbStart' : 'onbNext')}
              </button>
            )}
            {index > 0 && (
              <button type="button" className="btn btn-quiet" onClick={() => go(index - 1)}>
                {t('onbBack')}
              </button>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

const TITLES = {
  meet: 'onbMeetTitle',
  engine: 'onbEngineTitle',
  team: 'onbTeamTitle',
  message: 'onbMessageTitle',
} as const;

function MeetStep() {
  const t = useT();
  return (
    <>
      <p className="onb-lead">{t('onbMeetBody')}</p>
      <p className="onb-aside">{t('onbMeetPlan')}</p>
    </>
  );
}

function EngineStep({ bridge, status, ready, onCheck }: { bridge: MajarraBridge; status: ConnectStatus; ready: boolean; onCheck: () => void }) {
  const t = useT();
  const engine = ENGINES.claude;
  return (
    <>
      <p className="onb-lead">{t('onbEngineBody')}</p>
      <div className="onb-engine" aria-busy={status.kind === 'checking'}>
        <EngineConnect
          engine={engine}
          status={status}
          onRecheck={onCheck}
          onOpenInstall={openInstallVia(bridge, engine)}
          // navigator.clipboard is denied in Electron, so Copy goes through the preload.
          onCopy={typeof bridge.copyText === 'function' ? bridge.copyText.bind(bridge) : undefined}
        />
      </div>
      {status.kind !== 'checking' && (
        <p role="status" className="onb-aside">
          {ready ? fillTemplate(t('onbEngineReady'), { engine: engine.name }) : t('onbEngineLater')}
        </p>
      )}
    </>
  );
}

function TeamStep({ bridge, bots, onRename, onOpenMemory }: Pick<OnboardingProps, 'bridge' | 'bots' | 'onRename' | 'onOpenMemory'>) {
  const t = useT();
  const listId = useId();
  const privacyId = useId();
  const [room, setRoom] = useState<RoomSummary | null>(null);
  useEffect(() => {
    let live = true;
    void listRooms(bridge).then((r) => {
      if (live && r.ok) setRoom(r.rooms[0] ?? null);
    });
    return () => {
      live = false;
    };
  }, [bridge]);

  return (
    <>
      <p className="onb-lead">{t('onbTeamBody')}</p>
      {bots === null ? (
        <p role="status" className="onb-aside">
          {t('onbTeamLoading')}
        </p>
      ) : bots.length === 0 ? (
        <p className="onb-aside">{t('onbTeamEmpty')}</p>
      ) : (
        <>
          <p id={listId} className="sr-only">
            {t('onbTeamList')}
          </p>
          <ul className="onb-team" aria-labelledby={listId}>
            {bots.map((bot) => {
              // The bot's own description first, else the role prompt's opening line.
              const line = bot.description.trim() || roleLine(bot.rolePrompt);
              return (
                <li key={bot.id} className="onb-bot">
                  <Planet color={bot.avatar} id={bot.id} size={36} />
                  <span className="onb-bot-text">
                    <bdi className="onb-bot-name" dir="auto">
                      {bot.name}
                    </bdi>
                    {line && (
                      <span className="onb-bot-role" dir="auto">
                        {line}
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    className="btn btn-quiet btn-small"
                    aria-label={fillTemplate(t('onbRenameBot'), { name: bot.name })}
                    onClick={() => onRename(bot)}
                  >
                    {t('onbRename')}
                  </button>
                </li>
              );
            })}
            {room && (
              <li className="onb-bot onb-room">
                <span className="onb-room-mark">
                  <LineIcon name="room" />
                </span>
                <span className="onb-bot-text">
                  <bdi className="onb-room-name" dir="auto">
                    {room.name}
                  </bdi>
                  <span className="onb-bot-role">{t('onbTeamRoom')}</span>
                </span>
              </li>
            )}
          </ul>
        </>
      )}
      <aside className="onb-privacy" aria-labelledby={privacyId}>
        <h3 id={privacyId}>{t('onbPrivacyTitle')}</h3>
        <p>{t('onbPrivacy')}</p>
        <p>{t('onbMemory')}</p>
        {onOpenMemory && (
          <button type="button" className="btn btn-small" onClick={onOpenMemory}>
            {t('onbOpenMemory')}
          </button>
        )}
      </aside>
    </>
  );
}

function MessageStep({ heading, starter, onStarter }: { heading: string; starter: MessageKey; onStarter: (starter: (typeof STARTERS)[number]) => void }) {
  const t = useT();
  const name = useId();
  return (
    <>
      <p className="onb-lead">{t('onbMessageBody')}</p>
      <div className="onb-starters" role="radiogroup" aria-labelledby={heading}>
        {STARTERS.map((key) => (
          <label key={key} className="onb-starter">
            <input type="radio" name={name} checked={starter === key} onChange={() => onStarter(key)} />
            <span>{t(key)}</span>
          </label>
        ))}
      </div>
      <p className="onb-aside">{t('onbMessageHint')}</p>
    </>
  );
}
