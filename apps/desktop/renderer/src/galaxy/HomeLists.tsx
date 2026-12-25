import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { RoutineSummary, ThreadSummary } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { Planet } from '../planets/Planet';
import { formatWhen } from '../routines/schedule';
import { RoutineMark, type RoutineTarget } from '../routines/RoutineMark';
import { needWords, type NeedsYou } from '../shell/needsYou';
import { sinceWords } from '../shell/shortWhen';
import { useMinute } from '../shell/useMinute';
import { LoadError } from '../states/Blocks';
import { WorkMark } from '../states/WorkMark';
import { fillTemplate, type BotView, type RoomView } from './model';

/** Rows a list shows before its button for the rest. */
export const HOME_ROWS = 4;

export interface HomeListsProps {
  bots: readonly BotView[];
  rooms: readonly RoomView[];
  threads: readonly ThreadSummary[];
  needs: readonly NeedsYou[];
  /** Null where there are none to have: before main answers. */
  routines: readonly RoutineSummary[] | null;
  routinesFailed?: boolean;
  onOpenNeed: (need: NeedsYou) => void;
  onOpenRoutine: (routine: RoutineSummary) => void;
  onNewRoutine: () => void;
  onAllRoutines: () => void;
  onRetryRoutines: () => void;
}

/** "tomorrow at 9:00" at the start of a line. */
const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/** Under the composer on Home: what waits for the person, and what their bots do next on their own. */
export function HomeLists({ bots, rooms, threads, needs, routines, routinesFailed = false, onOpenNeed, onOpenRoutine, onNewRoutine, onAllRoutines, onRetryRoutines }: HomeListsProps) {
  const now = useMinute();
  return (
    <div className="home-lists">
      <Needs needs={needs} bots={bots} threads={threads} now={now} onOpen={onOpenNeed} />
      {routines && (
        <ComingUp
          routines={routines}
          failed={routinesFailed}
          bots={bots}
          rooms={rooms}
          now={now}
          onOpen={onOpenRoutine}
          onNew={onNewRoutine}
          onAll={onAllRoutines}
          onRetry={onRetryRoutines}
        />
      )}
    </div>
  );
}

/** "Operator, 4m" or "Tomorrow at 9:00, Operator": a name in another script keeps its own direction. */
function Line({ who, first, rest }: { who: string; first?: string; rest?: string }) {
  return (
    <span>
      {first !== undefined && `${first}, `}
      <bdi>{who}</bdi>
      {rest !== undefined && `, ${rest}`}
    </span>
  );
}

function Part({ heading, children }: { heading: MessageKey; children: ReactNode }) {
  const t = useT();
  const id = useId();
  return (
    <section className="home-part" aria-labelledby={id}>
      <h3 id={id} className="home-heading">
        {t(heading)}
      </h3>
      {children}
    </section>
  );
}

interface NeedsProps extends Pick<HomeListsProps, 'needs' | 'bots' | 'threads'> {
  now: number;
  onOpen: (need: NeedsYou) => void;
}

function Needs({ needs, bots, threads, now, onOpen }: NeedsProps) {
  const t = useT();
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  // The button goes away with the press, so the focus moves on to the first row it brought.
  useLayoutEffect(() => {
    if (all) list.current?.children[HOME_ROWS]?.querySelector('button')?.focus();
  }, [all]);
  if (needs.length === 0) {
    return (
      <Part heading="sideNeedsYou">
        <p className="home-none">{t('homeNothing')}</p>
      </Part>
    );
  }
  const shown = all ? needs : needs.slice(0, HOME_ROWS);
  return (
    <Part heading="sideNeedsYou">
      <ul ref={list} className="rows">
        {shown.map((need) => {
          const { bot, chat, line } = needWords(need, bots, threads, t);
          return (
            <li key={need.threadId}>
              <button type="button" className="row home-row" title={line} onClick={() => onOpen(need)}>
                <span className="home-mark" aria-hidden="true">
                  {bot ? <Planet color={bot.color} id={bot.id} size={36} state="waiting" label={t('botStateWaiting')} moons={bot.helpers ?? 0} /> : <WorkMark state="waiting" />}
                </span>
                <span className="row-text">
                  <span dir="auto">{chat}</span>{' '}
                  <span>
                    {bot && (
                      <>
                        <bdi>{bot.name}</bdi>:{' '}
                      </>
                    )}
                    <bdi>{line}</bdi>
                  </span>
                </span>
                <span className="row-end">{sinceWords(need.since, now, t)}</span>
                <LineIcon name="chevron" className="home-go" />
              </button>
            </li>
          );
        })}
      </ul>
      {needs.length > shown.length && (
        <button type="button" className="btn btn-quiet btn-small home-more" onClick={() => setAll(true)}>
          {fillTemplate(t('homeShowMore'), { n: String(needs.length - shown.length) })}
        </button>
      )}
    </Part>
  );
}

interface ComingUpProps extends Pick<HomeListsProps, 'bots' | 'rooms'> {
  routines: readonly RoutineSummary[];
  failed: boolean;
  now: number;
  onOpen: (routine: RoutineSummary) => void;
  onNew: () => void;
  onAll: () => void;
  onRetry: () => void;
}

function ComingUp({ routines, failed, bots, rooms, now, onOpen, onNew, onAll, onRetry }: ComingUpProps) {
  const t = useT();
  if (failed) {
    return (
      <Part heading="homeComingUp">
        <LoadError onRetry={onRetry}>{t('homeRoutinesFailed')}</LoadError>
      </Part>
    );
  }
  // Main says when each one runs next; here they are only put in order.
  const next = routines
    .flatMap((routine) => (routine.enabled && routine.nextRunAt !== null ? [{ routine, at: Date.parse(routine.nextRunAt) }] : []))
    .sort((a, b) => a.at - b.at);
  if (next.length === 0) {
    return (
      <Part heading="homeComingUp">
        <p className="home-none">{t('homeNothingSoon')}</p>
        <button type="button" className="btn btn-quiet btn-small home-more" aria-haspopup="dialog" onClick={onNew}>
          <LineIcon name="plus" size={16} />
          {t('routineNew')}
        </button>
      </Part>
    );
  }
  return (
    <Part heading="homeComingUp">
      <ul className="rows">
        {next.slice(0, HOME_ROWS).map(({ routine, at }) => {
          const bot = bots.find((b) => b.id === routine.botId);
          const room = rooms.find((r) => r.id === routine.roomId);
          const target: RoutineTarget = bot ? { kind: 'bot', color: bot.color } : { kind: room ? 'room' : 'none' };
          const when = capital(formatWhen(at, now));
          return (
            <li key={routine.id}>
              <button type="button" className="row home-row" aria-haspopup="dialog" title={routine.name} onClick={() => onOpen(routine)}>
                <span className="home-mark">
                  <RoutineMark target={target} size={36} />
                </span>
                <span className="row-text">
                  <span dir="auto">{routine.name}</span>{' '}
                  <Line who={bot?.name ?? room?.name ?? t('routineTargetMissing')} first={when} />
                </span>
                <LineIcon name="chevron" className="row-end home-go" />
              </button>
            </li>
          );
        })}
      </ul>
      {next.length > HOME_ROWS && (
        <button type="button" className="btn btn-quiet btn-small home-more" onClick={onAll}>
          {t('homeAllRoutines')}
        </button>
      )}
    </Part>
  );
}
