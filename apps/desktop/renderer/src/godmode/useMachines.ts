import { useEffect, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { listMachines, type MachineView } from '../settings/machines';

const NONE: readonly MachineView[] = [];

/** The person's other computers, to say a place by its name. Asked for once, when there is one to name. */
export function useMachines(bridge: MajarraBridge | null, wanted: boolean): readonly MachineView[] {
  const [machines, setMachines] = useState(NONE);
  const ask = wanted ? bridge : null;
  useEffect(() => {
    if (!ask) return undefined;
    let live = true;
    void listMachines(ask).then((r) => {
      if (live && r.ok) setMachines(r.value);
    });
    return () => {
      live = false;
    };
  }, [ask]);
  return machines;
}
