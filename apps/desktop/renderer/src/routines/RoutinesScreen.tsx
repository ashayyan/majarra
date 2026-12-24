import { useEffect, useId, useRef } from 'react';
import type { BotSummary, RoomSummary, RoutineRunStatus, RoutineSummary } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { RoutineMark, type RoutineTarget } from './RoutineMark';
import { EVENT_SOURCE_TEXT, formatDay, formatTime, formatWhen } from './schedule';
import { useMinute } from '../shell/useMinute';

/** Last outcomes a row marks: a failed run, a missed time, a limit that held it back. */
const LAST_MARK: Partial<Record<RoutineRunStatus, { key: MessageKey; bad?: true }>> = {
  error: { key: 'routineLastFailed', bad: true },
  missed: { key: 'routineLastMissed' },
  refused: { key: 'routineLastCapped' },
};

const HOUR = 60 * 60_000;

interface RoutinesScreenProps {
  routines: readonly RoutineSummary[];
  bots: readonly BotSummary[];
  rooms: readonly RoomSummary[];
  /** Opens the editor; null makes a new one. */
  onEdit: (routine: RoutineSummary | null) => void;
  /** The routine whose editor is open, or 'new'. */
  open: string | null;
  /** Polite line after a create, an edit or a delete. */
  status: string;
  onClose: () => void;
}

interface Group {
  key: string;
  title: string;
  rows: { routine: RoutineSummary; at: number | null }[];
}

/** When a routine next runs, or null: paused, started by an event, or nothing ahead. */
const nextOf = (routine: RoutineSummary): number | null => {
  const at = routine.enabled && routine.nextRunAt !== null ? Date.parse(routine.nextRunAt) : Number.NaN;
  return Number.isFinite(at) ? at : null;
};

/** The routines by the day they next run on, soonest first; then what waits for something else. */
function groupsOf(routines: readonly RoutineSummary[], now: number, t: (key: MessageKey) => string): Group[] {
  const groups = new Map<string, Group>();
  const put = (key: string, title: string, routine: RoutineSummary, at: number | null) => {
    const group = groups.get(key) ?? { key, title, rows: [] };
    group.rows.push({ routine, at });
    groups.set(key, group);
  };
  const timed = routines.flatMap((routine) => {
    const at = nextOf(routine);
    return at === null ? [] : [{ routine, at }];
  });
  for (const { routine, at } of timed.sort((a, b) => a.at - b.at)) {
    const day = formatDay(at, now);
    put(`day:${day}`, day, routine, at);
  }
  const waiting = routines.filter((r) => nextOf(r) === null);
  for (const r of waiting) if (r.enabled && r.schedule.kind === 'event') put('event', t('routineGroupEvents'), r, null);
  for (const r of waiting) if (r.enabled && r.schedule.kind !== 'event') put('none', t('routineGroupNone'), r, null);
  for (const r of waiting) if (!r.enabled) put('paused', t('routineGroupPaused'), r, null);
  return [...groups.values()];
}

/**
 * P5-F4: the next runs, day by day: the time, the bot or room each one wakes, and its name. Then
 * the routines that wait for an event, have nothing ahead or are paused. A row opens its editor,
 * and a failed, missed or capped last run is said in it.
 */
export function RoutinesScreen({ routines, bots, rooms, onEdit, open, status, onClose }: RoutinesScreenProps) {
  const t = useT();
  const id = useId();
  const now = useMinute();
  const heading = useRef<HTMLHeadingElement>(null);
  // Start reading at the screen's title.
  useEffect(() => heading.current?.focus(), []);

  const row = ({ routine, at }: Group['rows'][number]) => {
    const bot = routine.botId ? bots.find((b) => b.id === routine.botId) : undefined;
    const room = routine.roomId ? rooms.find((r) => r.id === routine.roomId) : undefined;
    const target: RoutineTarget = bot ? { kind: 'bot', color: bot.avatar } : room ? { kind: 'room' } : { kind: 'none' };
    const mark = routine.lastStatus ? LAST_MARK[routine.lastStatus] : undefined;
    const details = `${id}-${routine.id}`;
    // The day is the heading and the time stands at the start; a run within the hour says how soon.
    const soon = at !== null && at - now < HOUR;
    return (
      <li key={routine.id}>
        <button
          type="button"
          className="row routine-row"
          aria-label={fillTemplate(t('routineRowLabel'), { name: routine.name })}
          aria-describedby={details}
          aria-haspopup="dialog"
          aria-expanded={open === routine.id}
          data-enabled={routine.enabled}
          title={routine.name}
          onClick={() => onEdit(routine)}
        >
          {/* Kept without a time too, so every planet and name stands in one line down the page. */}
          <span className="routine-row-time" aria-hidden="true">
            {at !== null && formatTime(at)}
          </span>
          <RoutineMark target={target} enabled={routine.enabled} size={42} />
          <span className="row-text">
            <span dir="auto">{routine.name}</span>
            <span id={details}>
              <span className="sr-only">{t('routineTargetWord')}</span>{' '}
              <bdi>{bot?.name ?? room?.name ?? t('routineTargetMissing')}</bdi>
              {at !== null ? (
                <span className={soon ? undefined : 'sr-only'}>
                  {', '}
                  <span className="sr-only">{t('routineNextWord')}</span>{' '}
                  {formatWhen(at, now)}
                </span>
              ) : !routine.enabled ? (
                <span className="sr-only">, {t('routinePaused')}</span>
              ) : routine.schedule.kind === 'event' ? (
                <>
                  {'. '}
                  {fillTemplate(t('routineOnEvent'), { source: t(EVENT_SOURCE_TEXT[routine.schedule.source]), name: routine.schedule.name })}
                </>
              ) : (
                <span className="sr-only">, {t('routineNoNextRun')}</span>
              )}
              {mark && <span className="sr-only">. {t(mark.key)}</span>}
            </span>
          </span>
          {mark && (
            <span className="routine-row-mark" data-bad={mark.bad} aria-hidden="true">
              {mark.bad && <LineIcon name="warning" size={16} />}
              <span>{t(mark.key)}</span>
            </span>
          )}
        </button>
      </li>
    );
  };

  return (
    <section
      className="view"
      aria-labelledby={id}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        e.preventDefault();
        onClose();
      }}
    >
      <header className="view-head">
        <div>
          <h2 id={id} ref={heading} tabIndex={-1}>
            {t('routinesNav')}
          </h2>
          <p>{t('routinesIntro')}</p>
        </div>
        <div className="routines-actions">
          <button type="button" className="btn btn-quiet" onClick={onClose} aria-keyshortcuts="Escape">
            {t('connBack')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            data-routine-add=""
            aria-haspopup="dialog"
            aria-expanded={open === 'new'}
            onClick={() => onEdit(null)}
          >
            <LineIcon name="plus" size={16} />
            {t('routineNew')}
          </button>
        </div>
      </header>
      <div className="view-body">
        <p role="status" className="routines-status">
          {status}
        </p>
        {routines.length === 0 ? (
          <div className="routines-none">
            <LineIcon name="time" size={28} className="empty-mark" />
            <p>{t('routinesEmpty')}</p>
          </div>
        ) : (
          groupsOf(routines, now, t).map((group) => (
            <section key={group.key} className="routine-day" aria-labelledby={`${id}-${group.key}`}>
              <h3 id={`${id}-${group.key}`}>{group.title}</h3>
              <ul className="rows" aria-labelledby={`${id}-${group.key}`}>
                {group.rows.map(row)}
              </ul>
            </section>
          ))
        )}
      </div>
    </section>
  );
}
