/**
 * The bar that shows while any bot controls the PC (P11-B10), with Stop. It asks main every two
 * seconds, so a stop from the kill switch hotkey shows here too. Nothing is drawn while no bot
 * holds control.
 */
import { useEffect, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { useT } from '../i18n';
import { getPc, stopPc } from './api';

export const PC_BAR_POLL_MS = 2_000;

export function PcBar({ bridge }: { bridge: MajarraBridge | null }) {
  const t = useT();
  const [active, setActive] = useState<string[]>([]);

  useEffect(() => {
    if (!bridge) return;
    let live = true;
    const check = () =>
      void getPc(bridge).then((r) => {
        if (live && r.ok) setActive(r.value.active);
      });
    check();
    const timer = setInterval(check, PC_BAR_POLL_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [bridge]);

  if (!bridge || active.length === 0) return null;
  return (
    <div className="pc-bar" role="status">
      <span className="pc-bar-dot" aria-hidden="true" />
      <span>{active.length === 1 ? t('pcBarOne') : t('pcBarMany')}</span>
      <button
        type="button"
        className="btn btn-bad-fill btn-small"
        onClick={() =>
          void stopPc(bridge).then((r) => {
            if (r.ok) setActive(r.value.active);
          })
        }
      >
        {t('pcBarStop')}
      </button>
    </div>
  );
}
