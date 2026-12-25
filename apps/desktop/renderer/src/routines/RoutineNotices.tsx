import { useEffect, useRef, useState } from 'react';
import { onRoutineFired, type MajarraBridge, type RoutineFired } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { useNoticesShown } from '../shell/NoticeTray';
import { SuhailNote } from '../states/SuhailNote';
import { BotTitle } from '../bots/BotTitle';
import { fillTemplate } from '../galaxy/model';

/** At most this many notices at once; the oldest goes first. */
export const MAX_NOTICES = 3;

/** What a routine with its notices off still says: a run that failed, was refused, or was stopped (a cap mid-run is reported as cancelled). */
const SAID_WHEN_QUIET: ReadonlySet<RoutineFired['status']> = new Set(['error', 'refused', 'cancelled']);

/** Main's code for a run that settled and paused its routine: a site turned it away three times in a row. */
const SITE_BLOCKED_PAUSED = 'SITE_BLOCKED_PAUSED';

/** Why a firing was refused or skipped, in words (main's codes). */
const REASON: Readonly<Record<string, MessageKey>> = {
  ROUTINE_CAP_REACHED: 'routineFiredCap',
  BOT_BUDGET_REACHED: 'routineFiredBudget',
  ROOM_CAP_REACHED: 'routineFiredRoomCap',
  BUSY: 'routineFiredBusy',
  ROOM_EMPTY: 'routineFiredRoomEmpty',
  TARGET_NOT_FOUND: 'routineFiredTargetGone',
  NOT_FOUND: 'routineFiredTargetGone',
  ENGINE_NOT_UNATTENDED: 'routineFiredEngine',
};

/** The notice's sentence ("{name}" is the routine's own name) and whether something went wrong. */
export function firedText(fired: RoutineFired): { key: MessageKey; reason: MessageKey | null; tone: 'notice' | 'error' } {
  if (fired.code === SITE_BLOCKED_PAUSED) return { key: 'routineFiredPaused', reason: 'routineFiredSiteBlocked', tone: 'notice' };
  const catchUp = fired.trigger === 'catch_up';
  switch (fired.status) {
    case 'running':
      return { key: catchUp ? 'routineFiredCatchUp' : 'routineFiredRunning', reason: null, tone: 'notice' };
    case 'done':
      return { key: catchUp ? 'routineFiredDoneCatchUp' : 'routineFiredDone', reason: null, tone: 'notice' };
    case 'error':
      return { key: 'routineFiredError', reason: null, tone: 'error' };
    case 'cancelled':
      return { key: 'routineFiredCancelled', reason: null, tone: 'notice' };
    case 'refused':
      return { key: 'routineFiredRefused', reason: (fired.code && REASON[fired.code]) || 'routineFiredLimit', tone: 'notice' };
    case 'skipped':
      return { key: 'routineFiredSkipped', reason: (fired.code && REASON[fired.code]) || null, tone: 'notice' };
    case 'missed':
      return { key: 'routineFiredMissed', reason: null, tone: 'notice' };
  }
}

interface RoutineNoticesProps {
  bridge: MajarraBridge;
  /** Open the thread a firing used. */
  onOpen: (fired: RoutineFired) => void;
  /** Every push, so the rail re-reads the routine's last run and next time. */
  onFired?: (fired: RoutineFired) => void;
  /** True for a routine whose person turned its notices off: only a failed, refused or stopped run, or a pause, shows. */
  quiet?: (routineId: string) => boolean;
}

/**
 * AC10 (P5-F4): a routine ran without you, said in the notices' tray. One
 * notice per routine (a run that settles replaces its "is running" notice), newest first, at most three, each
 * with Open (the thread it used) and Dismiss. Calm: a polite status unless the run failed.
 */
export function RoutineNotices({ bridge, onOpen, onFired, quiet }: RoutineNoticesProps) {
  const t = useT();
  const [notices, setNotices] = useState<readonly RoutineFired[]>([]);
  // The latest callback, without subscribing again on every render.
  const firedRef = useRef(onFired);
  const quietRef = useRef(quiet);
  useEffect(() => {
    firedRef.current = onFired;
    quietRef.current = quiet;
  });

  useEffect(
    () =>
      onRoutineFired(bridge, (fired) => {
        const told =
          !quietRef.current?.(fired.routineId) || SAID_WHEN_QUIET.has(fired.status) || fired.code === SITE_BLOCKED_PAUSED;
        setNotices((list) => {
          const others = list.filter((n) => n.routineId !== fired.routineId);
          return told ? [...others, fired].slice(-MAX_NOTICES) : others;
        });
        firedRef.current?.(fired);
      }),
    [bridge],
  );

  const dismiss = (routineId: string) => setNotices((list) => list.filter((n) => n.routineId !== routineId));

  const shown = useNoticesShown('routines', notices.length);
  if (shown === 0) return null;
  return (
    <section className="routine-notices" aria-label={t('routineNoticesLabel')}>
      {notices.toReversed().slice(0, shown).map((fired) => {
        const { key, reason, tone } = firedText(fired);
        return (
          <div key={fired.routineId} className="routine-notice" data-status={fired.status}>
            <SuhailNote
              tone={tone}
              action={
                <span className="routine-notice-actions">
                  {fired.threadId !== null && (
                    <button
                      type="button"
                      className="btn btn-primary btn-small"
                      aria-label={fillTemplate(t('routineFiredOpenLabel'), { name: fired.name })}
                      onClick={() => {
                        dismiss(fired.routineId);
                        onOpen(fired);
                      }}
                    >
                      {t('routineFiredOpen')}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-small"
                    aria-label={fillTemplate(t('routineFiredDismissLabel'), { name: fired.name })}
                    onClick={() => dismiss(fired.routineId)}
                  >
                    {t('routineFiredDismiss')}
                  </button>
                </span>
              }
            >
              <p className="suhail-note-text">
                <BotTitle template={t(key)} name={fired.name} />
              </p>
              {reason && <p className="suhail-note-aside">{t(reason)}</p>}
            </SuhailNote>
          </div>
        );
      })}
    </section>
  );
}
