/**
 * "Works on" (2026-12-19): the machine one bot works on, in its editor once the bot exists. This PC
 * unless the person picks a machine from Settings > Advanced > Machines. Saved as it changes.
 */
import { useEffect, useId, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { useT } from '../i18n';
import { listMachines, machineOfBot, setMachineForBot, type MachineView } from './machines';

const LOCAL = 'local';

export function MachinePicker({ bridge, botId }: { bridge: MajarraBridge; botId: string }) {
  const t = useT();
  const ids = { select: useId(), hint: useId(), error: useId() };
  const [machines, setMachines] = useState<MachineView[] | null>(null);
  const [picked, setPicked] = useState<string>(LOCAL);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    void Promise.all([listMachines(bridge), machineOfBot(bridge, botId)]).then(([list, pick]) => {
      if (!live) return;
      setMachines(list.ok ? list.value : []);
      if (pick.ok) setPicked(pick.value ?? LOCAL);
    });
    return () => {
      live = false;
    };
  }, [bridge, botId]);

  const pick = async (value: string) => {
    if (busy) return;
    const before = picked;
    setPicked(value);
    setBusy(true);
    const r = await setMachineForBot(bridge, botId, value === LOCAL ? null : value);
    setBusy(false);
    if (r.ok) {
      setPicked(r.value ?? LOCAL);
      setFailed(false);
    } else {
      setPicked(before);
      setFailed(true);
    }
  };

  return (
    <div className="bot-field machine-picker">
      <label htmlFor={ids.select} className="field-label">
        {t('machineWorksOn')}
      </label>
      <p id={ids.hint} className="field-hint">
        {t('machineWorksOnHint')}
      </p>
      <select
        id={ids.select}
        className="bot-input"
        value={picked}
        aria-describedby={failed ? `${ids.hint} ${ids.error}` : ids.hint}
        aria-busy={busy || undefined}
        disabled={machines === null}
        onChange={(e) => void pick(e.target.value)}
      >
        <option value={LOCAL}>{t('machineThisPc')}</option>
        {(machines ?? []).map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </select>
      {machines !== null && machines.length === 0 && <p className="field-hint">{t('machineWorksOnNone')}</p>}
      {failed && (
        <p id={ids.error} className="field-error" role="alert">
          {t('machineSaveFailed')}
        </p>
      )}
    </div>
  );
}
