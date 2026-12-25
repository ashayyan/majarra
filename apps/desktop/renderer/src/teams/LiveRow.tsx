import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { MajarraBridge } from '../bridge';
import { steerMessage } from '../chat/queue';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import type { PlanetColor } from '../planets/looks';
import { stopChat } from './api';
import { isAtWork, LIVE_PLANET, LIVE_WORD, type EngineUsed, type LiveState } from './live';
import type { TeamRoleKind } from './model';
import { RoleMark } from './RoleMark';
import { runsOn } from './roleWords';

/** What became of the words for a role that works. */
const TOLD: Readonly<Record<string, MessageKey>> = { steered: 'teamLiveTold', sent: 'teamLiveTold', queued: 'teamLiveToldLater', approval_pending: 'teamLiveToldAsk' };

/** A note for a role, not a document: main takes far more. */
const TELL_MAX = 4000;

interface LiveRowProps {
  bridge: MajarraBridge;
  name: string;
  kind: TeamRoleKind;
  /** The colour of the bot of its own; null without one. */
  color: PlanetColor | null;
  /** A helper is smaller than the role it helps. */
  small?: boolean;
  state: LiveState;
  used: EngineUsed;
  /** What the person picked for it, where that can differ from what it runs on. */
  planned?: EngineUsed;
  /** How long it has worked, in words. */
  time?: string | null;
  /** Its chat; null until its turn comes. */
  threadId: string | null;
  onOpen: ((threadId: string) => void) | undefined;
  children?: ReactNode;
}

/** One role or helper at work: its planet, how it stands in a word, what it runs on, and what the person can do with it now. */
export function LiveRow({ bridge, name, kind, color, small = false, state, used, planned, time = null, threadId, onOpen, children }: LiveRowProps) {
  const t = useT();
  const id = useId();
  const [telling, setTelling] = useState<string | null>(null);
  const [said, setSaid] = useState<{ words: string; bad: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const tellButton = useRef<HTMLButtonElement>(null);
  const named = (key: MessageKey) => fillTemplate(t(key), { role: name });
  const atWork = threadId !== null && isAtWork(state);
  const now = runsOn(t, used);
  const picked = planned ? runsOn(t, planned) : now;

  const shut = () => {
    setTelling(null);
    tellButton.current?.focus();
  };
  const tell = async (e: FormEvent) => {
    e.preventDefault();
    if (threadId === null || telling === null || telling.trim() === '' || busy) return;
    setBusy(true);
    const answer = await steerMessage(bridge, threadId, telling.trim());
    setBusy(false);
    const passed = answer.ok ? TOLD[answer.data.outcome] : undefined;
    const kept = passed === undefined || passed === 'teamLiveToldAsk';
    setSaid({ words: named(passed ?? 'teamLiveToldFailed'), bad: kept });
    if (!kept) shut();
  };
  const stop = async () => {
    if (threadId === null || busy) return;
    setBusy(true);
    const stopped = await stopChat(bridge, threadId);
    setBusy(false);
    setSaid({ words: named(stopped.ok ? 'teamLiveStopped' : 'teamLiveStopFailed'), bad: !stopped.ok });
  };

  return (
    <li className="team-live-row" data-state={state} data-small={small || undefined}>
      <div className="team-live-main">
        <RoleMark kind={kind} color={color} size={small ? 24 : 40} now={{ state: LIVE_PLANET[state], label: t(LIVE_WORD[state]) }} />
        <div className="team-live-text">
          <b dir="auto">{name}</b>
          <span className="team-live-state">
            <span className={state === 'needs_you' ? 'tag' : undefined} data-tone={state === 'needs_you' ? 'needs-you' : undefined}>
              {t(LIVE_WORD[state])}
            </span>
            {time !== null && <span>{time}</span>}
          </span>
          <span className="team-live-on">
            {now}
            {picked !== now && <span>{fillTemplate(t('teamLivePlanned'), { planned: picked })}</span>}
          </span>
        </div>
        <div className="team-live-do">
          {atWork && (
            <>
              <button ref={tellButton} type="button" className="btn btn-icon" aria-label={named('teamLiveSteer')} title={named('teamLiveSteer')} aria-expanded={telling !== null} onClick={() => (telling === null ? setTelling('') : shut())}>
                <LineIcon name="chat" size={16} />
              </button>
              <button type="button" className="btn btn-icon" aria-label={named('teamLiveStop')} title={named('teamLiveStop')} aria-disabled={busy || undefined} onClick={() => void stop()}>
                <LineIcon name="stop" size={16} />
              </button>
            </>
          )}
          {threadId !== null && onOpen && (
            <button type="button" className="btn btn-icon" aria-label={named('teamLiveOpen')} title={named('teamLiveOpen')} onClick={() => onOpen(threadId)}>
              <LineIcon name="external" size={16} />
            </button>
          )}
        </div>
      </div>
      {telling !== null && atWork && (
        <form
          className="team-live-tell"
          onSubmit={(e) => void tell(e)}
          onKeyDown={(e) => {
            if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
            e.preventDefault();
            e.stopPropagation();
            shut();
          }}
        >
          <label htmlFor={`${id}-tell`} className="sr-only">
            {named('teamLiveSteer')}
          </label>
          <input id={`${id}-tell`} className="field" autoFocus autoComplete="off" maxLength={TELL_MAX} placeholder={named('teamLiveSteer')} value={telling} onChange={(e) => setTelling(e.target.value)} />
          <button type="submit" className="btn" aria-disabled={busy || telling.trim() === '' || undefined}>
            {t('chatSend')}
          </button>
        </form>
      )}
      <p role={said?.bad ? 'alert' : 'status'} className={said ? 'team-live-said' : 'sr-only'}>
        {said?.words}
      </p>
      {children}
    </li>
  );
}
