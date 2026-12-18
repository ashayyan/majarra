import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { listRooms, ONBOARDING_STEPS, type BotSummary, type MajarraBridge, type OnboardingStep, type RoomSummary } from '../bridge';
import { EngineConnect } from '../engines/EngineConnect';
import { openInstallVia, useEngineStatus } from '../engines/EngineGate';
import { ENGINES } from '../engines/detect';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { LanguageSwitch } from '../LanguageSwitch';
import { Constellation, Dunes, MajarraMark, Planet, Starfield, Suhail, useReducedMotion } from '../sprites';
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

/**
 * First-run welcome (P5-F2, primary flow steps 1 to 3 and the first message). A full-window
 * night sky: Suhail climbs one waypoint per step over the dunes, so the sky itself is the
 * progress; the words sit beside it. Every step can be skipped (Escape asks first), the language
 * switch is always there, focus lands on each step's heading and Tab stays inside.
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
  const index = ONBOARDING_STEPS.indexOf(step);

  // Each step starts with its heading focused, so a screen reader reads where you are.
  useLayoutEffect(() => {
    heading.current?.focus();
  }, [step]);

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
  const sky = { '--at': index } as CSSProperties;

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
        <header className="onb-bar">
          <MajarraMark size={32} />
          <h1 id={ids.label} className="onb-hello">
            {t('onbLabel')}
          </h1>
          <LanguageSwitch />
          <button ref={skipButton} type="button" className="btn btn-ghost onb-skip" aria-expanded={asking} onClick={ask}>
            {t('onbSkip')}
          </button>
        </header>

        {asking && (
          <div className="onb-ask" role="group" aria-labelledby={ids.ask}>
            <p id={ids.ask}>{t('onbSkipAsk')}</p>
            <div className="onb-actions">
              <button ref={keepButton} type="button" className="btn btn-primary" onClick={keepGoing}>
                {t('onbSkipNo')}
              </button>
              <button type="button" className="btn btn-ghost" onClick={onSkip}>
                {t('onbSkipYes')}
              </button>
            </div>
          </div>
        )}

        <div className="onb-body">
          <div className="onb-sky" style={sky} aria-hidden="true">
            <Starfield scale={4} />
            <ol className="onb-path">
              {ONBOARDING_STEPS.map((s, i) => (
                <li key={s} className="onb-mark" data-state={i < index ? 'past' : i === index ? 'here' : 'ahead'} />
              ))}
            </ol>
            <div className={step === 'meet' ? 'onb-star onb-star--rise' : 'onb-star'}>
              <span className="onb-riser">
                <Suhail scale={4} state={step === 'engine' ? 'thinking' : 'idle'} />
              </span>
            </div>
            <Dunes scale={3} className="onb-dunes" />
          </div>

          <section className="onb-step" aria-labelledby={ids.heading}>
            <p id={ids.progress} className="onb-progress" aria-live="polite">
              {progress}
            </p>
            <h2 id={ids.heading} ref={heading} tabIndex={-1} className="onb-title" aria-describedby={ids.progress}>
              {t(TITLES[step])}
            </h2>
            <StepBody {...props} />
            <div className="onb-actions onb-nav">
              {step === 'message' ? (
                <button type="button" className="btn btn-primary" onClick={() => props.onFinish(t('onbStarter'))}>
                  {t('onbFinish')}
                </button>
              ) : (
                <button type="button" className="btn btn-primary" onClick={() => go(index + 1)}>
                  {t(step === 'meet' ? 'onbStart' : 'onbNext')}
                </button>
              )}
              {index > 0 && (
                <button type="button" className="btn btn-ghost" onClick={() => go(index - 1)}>
                  {t('onbBack')}
                </button>
              )}
            </div>
          </section>
        </div>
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

function StepBody(props: OnboardingProps): ReactNode {
  switch (props.step) {
    case 'meet':
      return <MeetStep />;
    case 'engine':
      return <EngineStep bridge={props.bridge} />;
    case 'team':
      return <TeamStep bridge={props.bridge} bots={props.bots} onRename={props.onRename} onOpenMemory={props.onOpenMemory} />;
    case 'message':
      return <MessageStep />;
  }
}

function MeetStep() {
  const t = useT();
  return (
    <>
      <p className="onb-lead">{t('onbMeetBody')}</p>
      <p className="sand">{t('onbMeetPlan')}</p>
    </>
  );
}

function EngineStep({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const engine = ENGINES.claude;
  const { status, check } = useEngineStatus(bridge);
  const ready = status.kind === 'detected' && status.result.state === 'ready';
  return (
    <>
      <p className="onb-lead">{t('onbEngineBody')}</p>
      <div className="onb-engine" aria-busy={status.kind === 'checking'}>
        <EngineConnect engine={engine} status={status} onRecheck={check} onOpenInstall={openInstallVia(bridge, engine)} />
      </div>
      {ready ? (
        <p className="onb-ok">{fillTemplate(t('onbEngineReady'), { engine: engine.name })}</p>
      ) : (
        status.kind !== 'checking' && <p className="muted small">{t('onbEngineLater')}</p>
      )}
    </>
  );
}

function TeamStep({
  bridge,
  bots,
  onRename,
  onOpenMemory,
}: Pick<OnboardingProps, 'bridge' | 'bots' | 'onRename' | 'onOpenMemory'>) {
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

  const roomLabel = t('onbTeamRoom');
  const members = room && bots ? bots.filter((b) => room.memberIds.includes(b.id)) : [];

  return (
    <>
      <p className="onb-lead">{t('onbTeamBody')}</p>
      {bots === null ? (
        <p role="status" className="muted">
          {t('onbTeamLoading')}
        </p>
      ) : bots.length === 0 ? (
        <p className="sand">{t('onbTeamEmpty')}</p>
      ) : (
        <>
          <p id={listId} className="sr-only">
            {t('onbTeamList')}
          </p>
          <ul className="onb-team" aria-labelledby={listId}>
            {bots.map((bot) => {
              // P12-B12: the bot's own description first, else the role prompt's opening line.
              const line = bot.description.trim() || roleLine(bot.rolePrompt);
              return (
                <li key={bot.id} className="onb-bot" data-planet={bot.avatar}>
                  <Planet color={bot.avatar} scale={2} />
                  <div className="onb-bot-text">
                    <bdi className="onb-bot-name" dir="auto">
                      {bot.name}
                    </bdi>
                    {line && (
                      <span className="onb-bot-role sand small" dir="auto">
                        {line}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost onb-rename"
                    aria-label={fillTemplate(t('onbRenameBot'), { name: bot.name })}
                    onClick={() => onRename(bot)}
                  >
                    {t('onbRename')}
                  </button>
                </li>
              );
            })}
          </ul>
          {room && (
            <p className="onb-room sand small">
              <Constellation stars={members.map((b) => `var(--art-${b.avatar})` as const)} scale={2} />
              {/* The label and the name are separate runs: the name is user data in either script,
                  isolated so its direction never pulls the label's colon to its side. */}
              <span className="onb-room-label">{roomLabel}</span>
              <bdi className="onb-room-name" dir="auto">
                {room.name}
              </bdi>
            </p>
          )}
        </>
      )}
      <aside className="onb-privacy" aria-labelledby={privacyId}>
        <h3 id={privacyId} className="onb-privacy-title">
          {t('onbPrivacyTitle')}
        </h3>
        <p className="sand small">{t('onbPrivacy')}</p>
        <p className="sand small">{t('onbMemory')}</p>
        {onOpenMemory && (
          <button type="button" className="btn btn-ghost onb-memory" onClick={onOpenMemory}>
            {t('onbOpenMemory')}
          </button>
        )}
      </aside>
    </>
  );
}

function MessageStep() {
  const t = useT();
  return (
    <>
      <p className="onb-lead">{t('onbMessageBody')}</p>
      <blockquote className="onb-starter" dir="auto">
        {t('onbStarter')}
      </blockquote>
      <p className="muted small">{t('onbMessageHint')}</p>
    </>
  );
}
