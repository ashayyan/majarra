import { useEffect, useId, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { dayAndClock } from '../i18n/clock';
import { LineIcon } from '../icons/LineIcon';
import { EmptyNote, LoadError } from '../states/Blocks';
import { Skeleton } from '../states/Skeleton';
import { getGodHistory, type GodPast } from './api';
import { GodReport } from './GodReport';
import { useMachines } from './useMachines';
import { ENDING_WORDS, countWords, placeWords } from './words';

const KEPT = 50;
const SHOWN = 5;

type Load = { status: 'loading' } | { status: 'error' } | { status: 'absent' } | { status: 'ready'; sessions: readonly GodPast[] };

/** Settings: the God mode sessions so far, each opening its report in place. */
export function PastSessionsSection({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const titleId = useId();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);

  const [round, setRound] = useState(0);
  useEffect(() => {
    let live = true;
    void (async () => {
      const r = await getGodHistory(bridge, KEPT);
      if (!live) return;
      if (r.ok) setLoad({ status: 'ready', sessions: r.value });
      else setLoad({ status: r.code === 'NOT_IMPLEMENTED' || r.code === 'NOT_HANDLED' ? 'absent' : 'error' });
    })();
    return () => {
      live = false;
    };
  }, [bridge, round]);

  const sessions = load.status === 'ready' ? load.sessions : [];
  const machines = useMachines(bridge, sessions.some((s) => s.target.kind === 'machine'));
  if (load.status === 'absent') return null;
  const folds = sessions.length > SHOWN + 1;

  return (
    <section className="phone god-past" aria-labelledby={titleId}>
      <div className="catalogue-head">
        <h3 id={titleId} className="catalogue-title">
          {t('godPastTitle')}
        </h3>
        <p className="sand small">{t('godPastIntro')}</p>
      </div>
      {load.status === 'loading' && (
        <>
          <p className="sr-only">{t('godPastLoading')}</p>
          <Skeleton variant="list" />
        </>
      )}
      {load.status === 'error' && (
        <LoadError
          onRetry={() => {
            setLoad({ status: 'loading' });
            setRound((n) => n + 1);
          }}
        >
          {t('godPastFailed')}
        </LoadError>
      )}
      {load.status === 'ready' && sessions.length === 0 && <EmptyNote icon="shield">{t('godPastEmpty')}</EmptyNote>}
      {sessions.length > 0 && (
        <ul className="god-past-list">
          {(folds && !all ? sessions.slice(0, SHOWN) : sessions).map((s) => {
            const shown = open === s.id;
            return (
              <li key={s.id}>
                <button type="button" className="row" aria-expanded={shown} aria-controls={shown ? `${titleId}-${s.id}` : undefined} onClick={() => setOpen(shown ? null : s.id)}>
                  <span className="row-text">
                    <b dir="auto">{s.goal ?? t('godPastNoGoal')}</b>
                    <small>
                      {[dayAndClock(s.startedAt), fillTemplate(t('godPlaceOn'), { place: placeWords(s.target, machines, t) }), t(s.ended === null ? 'godPastOn' : ENDING_WORDS[s.ended])].join(', ')}
                    </small>
                    {s.waiting > 0 && <small data-needs-you="">{countWords(s.waiting, 'godWaitsOne', 'godWaitsMany', t)}</small>}
                  </span>
                  <LineIcon name="chevron" size={16} className="god-past-chevron" />
                </button>
                {shown && (
                  <div id={`${titleId}-${s.id}`} className="god-past-report">
                    <GodReport bridge={bridge} sessionId={s.id} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {folds && !all && (
        <button type="button" className="btn btn-quiet btn-small god-more" onClick={() => setAll(true)}>
          {t('godPastAll')}
        </button>
      )}
    </section>
  );
}
