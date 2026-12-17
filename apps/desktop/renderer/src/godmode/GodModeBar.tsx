/**
 * The red bar while God mode is on anywhere (2026-12-17): what it means, the time left to the
 * soonest end, what was spent against the cap, and Stop, which turns every session off. It asks
 * main every two seconds, so an end by the window, the job or the kill switch shows here too, and
 * counts the seconds down in between. Nothing is drawn while God mode is off.
 */
import { useEffect, useState } from 'react';
import type { GodModeView, MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { clock, getGodMode, secondsLeft, stopGodMode } from './api';

export const GOD_BAR_POLL_MS = 2_000;

export function GodModeBar({ bridge, now = Date.now }: { bridge: MajarraBridge | null; now?: () => number }) {
  const t = useT();
  const [view, setView] = useState<GodModeView | null>(null);
  const [at, setAt] = useState(now());

  useEffect(() => {
    if (!bridge) return;
    let live = true;
    const check = () =>
      void getGodMode(bridge).then((r) => {
        if (live && r.ok) setView(r.value);
      });
    check();
    const poll = setInterval(check, GOD_BAR_POLL_MS);
    const tick = setInterval(() => setAt(now()), 1_000);
    return () => {
      live = false;
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [bridge, now]);

  if (!bridge || !view) return null;
  // The window ending shows at once, before main's next answer.
  const sessions = view.sessions.filter((s) => Date.parse(s.endsAt) > at);
  if (sessions.length === 0) return null;
  const left = secondsLeft({ ...view, sessions }, at);
  const first = sessions[0];
  return (
    <div className="god-bar" role="status">
      <span className="god-bar-dot" aria-hidden="true" />
      <strong>{t('godBarOn')}</strong>
      <span className="god-bar-time">
        {fillTemplate(t('godBarLeft'), { time: clock(left) })}
      </span>
      {first && first.cap > 0 && (
        <span className="god-bar-spent">
          {fillTemplate(t('godBarSpent'), { spent: String(first.spent), cap: String(first.cap), currency: first.currency })}
        </span>
      )}
      <button
        type="button"
        className="btn btn-danger-fill btn-small"
        onClick={() =>
          void stopGodMode(bridge).then((r) => {
            if (r.ok) setView(r.value);
          })
        }
      >
        {t('godBarStop')}
      </button>
    </div>
  );
}
