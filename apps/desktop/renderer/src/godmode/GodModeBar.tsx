/**
 * The bar while God mode is on anywhere: where it works, whether a bot holds control of this PC, the
 * time left to the soonest end, what was spent against the cap, what waits for the person, and Stop,
 * which turns every session off and takes the control of this PC back from every bot. After a
 * restart a session is paused, and says so until the person carries on or ends it. An end by the
 * window, the job or the kill switch shows here too, and the seconds count down in between. Nothing
 * is drawn while God mode is off.
 */
import { useEffect, useId, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { stopPc } from '../pc/api';
import { clock, confirmGodMode, secondsLeft, stopGodMode, type GodResult, type GodView } from './api';
import { useFocusAfterStop } from './useFocusAfterStop';
import { useMachines } from './useMachines';
import { showGodView, showPcView, useGodView, usePcView } from './watch';
import { countWords, moneyWords, placeWords, whenWords } from './words';

const DAY_SECONDS = 86_400;

export function GodModeBar({ bridge, now = Date.now }: { bridge: MajarraBridge | null; now?: () => number }) {
  const t = useT();
  const id = useId();
  const view = useGodView(bridge);
  const control = (usePcView(bridge)?.active.length ?? 0) > 0;
  const moveOn = useFocusAfterStop();
  const [at, setAt] = useState(now);
  const [failed, setFailed] = useState(false);
  const machines = useMachines(bridge, view?.sessions.some((s) => s.target.kind === 'machine') ?? false);

  useEffect(() => {
    const tick = setInterval(() => setAt(now()), 1_000);
    return () => clearInterval(tick);
  }, [now]);

  if (!bridge || !view) return null;
  // The window ending shows at once, before main's next answer. A paused session's time stands still.
  const paused = view.sessions.filter((s) => s.status === 'paused');
  const on = view.sessions.filter((s) => s.status === 'on' && Date.parse(s.endsAt) > at);
  const take = (asked: Promise<GodResult<GodView>>) => {
    moveOn();
    void asked.then((r) => {
      setFailed(!r.ok);
      if (r.ok) showGodView(bridge, r.value);
    });
  };
  const stopAll = async () => {
    moveOn();
    const off = await stopGodMode(bridge);
    // After God mode: while it is on, main gives the bots it covers their control back.
    const free = await stopPc(bridge);
    setFailed(!off.ok);
    if (free.ok) showPcView(bridge, free.value);
    if (off.ok) showGodView(bridge, off.value);
  };
  const [first] = on;
  const left = secondsLeft({ sessions: on }, at);
  const waiting = on.reduce((n, s) => n + s.waiting, 0);
  const place = on.length > 1 ? fillTemplate(t('godBarMany'), { n: String(on.length) }) : first && fillTemplate(t('godPlaceOn'), { place: placeWords(first.target, machines, t) });
  return (
    <>
      {paused.map((s) => (
        <div key={s.id} className="god-bar" data-status="paused" role="status">
          <strong id={`${id}-${s.id}`} className="god-bar-state">
            {t('godPaused')}
          </strong>
          <span className="god-bar-place">{fillTemplate(t('godPlaceOn'), { place: placeWords(s.target, machines, t) })}</span>
          <span className="god-bar-actions">
            <button type="button" className="btn btn-small" aria-describedby={`${id}-${s.id}`} onClick={() => take(confirmGodMode(bridge, s.id))}>
              {t('godCarryOn')}
            </button>
            <button type="button" className="btn btn-quiet btn-small" aria-describedby={`${id}-${s.id}`} onClick={() => take(stopGodMode(bridge, s.id))}>
              {t('godEndIt')}
            </button>
          </span>
        </div>
      ))}
      {first && (
        <div className="god-bar" role="status">
          <strong className="god-bar-state">{t('godBarOn')}</strong>
          {control && on.every((s) => s.target.kind === 'pc') ? null : <span className="god-bar-place">{place}</span>}
          {control && <span className="god-bar-place">{t('godBarControl')}</span>}
          {/* It counts down on its own: read when asked for, never called out. */}
          <span className="god-bar-time" role="timer" aria-live="off">
            {left >= DAY_SECONDS ? fillTemplate(t('godBarUntil'), { time: whenWords(at + left * 1000, at) }) : fillTemplate(t('godBarLeft'), { time: clock(left) })}
          </span>
          {on.length === 1 && first.cap > 0 && (
            <span className="god-bar-spent">{fillTemplate(t('godBarSpent'), { spent: moneyWords(first.spent, first.currency), cap: moneyWords(first.cap, first.currency) })}</span>
          )}
          {waiting > 0 && (
            <span className="god-bar-waits" data-needs-you="">
              {countWords(waiting, 'godWaitsOne', 'godWaitsMany', t)}
            </span>
          )}
          <span className="god-bar-actions">
            <button type="button" className="btn btn-bad-fill btn-small" onClick={() => void stopAll()}>
              {t('godBarStop')}
            </button>
          </span>
        </div>
      )}
      {failed && (paused.length > 0 || first) && (
        <p className="god-bar-failed" role="alert">
          {t('godBarFailed')}
        </p>
      )}
    </>
  );
}
