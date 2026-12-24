import { useEffect, useId, useRef } from 'react';
import type { BotSummary, RoomSummary, RoutineRunStatus, RoutineSummary } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { useMinute } from '../shell/useMinute';
import { RoutineMark, type RoutineTarget } from './RoutineMark';
import { formatWhen } from './schedule';

/** Last outcomes a row marks: a failed run, a missed time, a limit that held it back. */
const LAST_MARK: Partial<Record<RoutineRunStatus, { key: MessageKey; bad?: true }>> = {
  error: { key: 'routineLastFailed', bad: true },
  missed: { key: 'routineLastMissed' },
  refused: { key: 'routineLastCapped' },
};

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

/**
 * P5-F4: the routines, each opening its editor. A row says who it wakes and the next run in plain
 * words; a paused one says so, and a failed, missed or capped last run is said beside it.
 */
export function RoutinesScreen({ routines, bots, rooms, onEdit, open, status, onClose }: RoutinesScreenProps) {
  const t = useT();
  const id = useId();
  const now = useMinute();
  const heading = useRef<HTMLHeadingElement>(null);
  // Start reading at the screen's title.
  useEffect(() => heading.current?.focus(), []);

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
          <button type="button" className="btn btn-primary" data-routine-add="" aria-haspopup="dialog" aria-expanded={open === 'new'} onClick={() => onEdit(null)}>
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
          <p className="sand">{t('routinesEmpty')}</p>
        ) : (
          <ul className="rows" aria-labelledby={id}>
            {routines.map((routine, i) => {
              const bot = routine.botId ? bots.find((b) => b.id === routine.botId) : undefined;
              const room = routine.roomId ? rooms.find((r) => r.id === routine.roomId) : undefined;
              const target: RoutineTarget = bot ? { kind: 'bot', color: bot.avatar } : room ? { kind: 'room' } : { kind: 'none' };
              const targetName = bot?.name ?? room?.name ?? t('routineTargetMissing');
              const at = routine.nextRunAt === null ? Number.NaN : Date.parse(routine.nextRunAt);
              const when = !routine.enabled ? t('routinePaused') : Number.isFinite(at) ? formatWhen(at, now) : t('routineNoNextRun');
              const mark = routine.lastStatus ? LAST_MARK[routine.lastStatus] : undefined;
              const detailsId = `${id}-${i}`;
              return (
                <li key={routine.id}>
                  <button
                    type="button"
                    className="row routine-row"
                    aria-label={fillTemplate(t('routineRowLabel'), { name: routine.name })}
                    aria-describedby={detailsId}
                    aria-haspopup="dialog"
                    aria-expanded={open === routine.id}
                    data-enabled={routine.enabled}
                    title={routine.name}
                    onClick={() => onEdit(routine)}
                  >
                    <RoutineMark target={target} enabled={routine.enabled} />
                    <span className="row-text">
                      <span dir="auto">{routine.name}</span>
                      <span id={detailsId}>
                        <span className="sr-only">{t('routineTargetWord')} </span>
                        <bdi>{targetName}</bdi>
                        {', '}
                        {routine.enabled && <span className="sr-only">{t('routineNextWord')} </span>}
                        <span>{when}</span>
                        {mark && <span data-bad={mark.bad}>{`. ${t(mark.key)}`}</span>}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
