import { useCallback, useEffect, useRef, useState } from 'react';
import { onUsageUpdated, type MajarraBridge } from '../bridge';

export type LedgerState<T> = { status: 'loading' } | { status: 'error' } | { status: 'ready'; value: T };

export interface Ledger<T> {
  state: LedgerState<T>;
  reload: () => void;
}

/**
 * One read of the ledger, repeated after every usage.updated push. The numbers on screen stay until
 * the new ones land, and an answer older than the newest request is dropped. `read` resolves null
 * when main has no usable answer; pass a stable function.
 */
export function useLedger<T>(
  bridge: MajarraBridge,
  read: (bridge: MajarraBridge) => Promise<T | null>,
): Ledger<T> {
  const [state, setState] = useState<LedgerState<T>>({ status: 'loading' });
  const latest = useRef(0);

  const load = useCallback(() => {
    const ticket = ++latest.current;
    void read(bridge).then((value) => {
      if (ticket !== latest.current) return;
      setState(value === null ? { status: 'error' } : { status: 'ready', value });
    });
  }, [bridge, read]);

  useEffect(() => {
    load();
    const off = onUsageUpdated(bridge, () => load());
    return () => {
      // Answers still on the way belong to an unmounted screen.
      latest.current += 1;
      off();
    };
  }, [bridge, load]);

  const reload = useCallback(() => {
    setState({ status: 'loading' });
    load();
  }, [load]);

  return { state, reload };
}
