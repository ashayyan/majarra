/**
 * The bar that shows while any bot controls the PC (P11-B10), with Stop. A stop from the kill switch
 * hotkey shows here too. Nothing is drawn while no bot holds control, and while God mode is on its
 * own bar says it and stops it.
 */
import { useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { useFocusAfterStop } from '../godmode/useFocusAfterStop';
import { showPcView, useGodView, usePcView } from '../godmode/watch';
import { useT } from '../i18n';
import { stopPc } from './api';

export function PcBar({ bridge }: { bridge: MajarraBridge | null }) {
  const t = useT();
  const god = useGodView(bridge);
  const active = usePcView(bridge)?.active ?? [];
  const [failed, setFailed] = useState(false);
  const moveOn = useFocusAfterStop();

  if (!bridge || active.length === 0 || god?.sessions.some((s) => s.status === 'on')) return null;
  const stop = async () => {
    moveOn();
    const r = await stopPc(bridge);
    setFailed(!r.ok);
    if (r.ok) showPcView(bridge, r.value);
  };
  return (
    <>
      <div className="pc-bar" role="status">
        <span className="pc-bar-dot" aria-hidden="true" />
        <span>{active.length === 1 ? t('pcBarOne') : t('pcBarMany')}</span>
        <button type="button" className="btn btn-bad-fill btn-small" onClick={() => void stop()}>
          {t('pcBarStop')}
        </button>
      </div>
      {failed && (
        <p className="god-bar-failed" role="alert">
          {t('godBarFailed')}
        </p>
      )}
    </>
  );
}
