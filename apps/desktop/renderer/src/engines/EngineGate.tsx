import { useCallback, useEffect, useRef, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { detectEngine, openVendorPage } from './api';
import { ENGINES } from './detect';
import { EngineConnect, type ConnectStatus } from './EngineConnect';

/**
 * Connect screen in the main area (P1-F4b). Asks main for engine.detect on mount and on
 * "check again", and shows the P1-F4a card until the engine is ready, then steps aside.
 * aria-busy marks when an answer is pending, so tests and screenshots can wait for it.
 * Claude Code only for now; Codex joins with P3.
 */
export function EngineGate({ bridge }: { bridge: MajarraBridge }) {
  const engine = ENGINES.claude;
  const [status, setStatus] = useState<ConnectStatus>({ kind: 'checking' });
  const latest = useRef(0);

  const ask = useCallback(() => {
    const ticket = ++latest.current;
    void detectEngine(bridge).then((next) => {
      // A slower earlier answer never overwrites a newer one.
      if (ticket === latest.current) setStatus(next);
    });
  }, [bridge]);

  // The first state is already 'checking', so mounting only asks.
  useEffect(() => {
    ask();
    return () => {
      latest.current += 1;
    };
  }, [ask]);

  const check = () => {
    setStatus({ kind: 'checking' });
    ask();
  };

  const ready = status.kind === 'detected' && status.result.state === 'ready';

  return (
    <div className="engine-gate" data-testid="engine-gate" aria-busy={status.kind === 'checking'}>
      {!ready && (
        <EngineConnect
          engine={engine}
          status={status}
          onRecheck={check}
          // Without a preload hook the link stays a plain target=_blank link: main's window-open
          // handler (P1-B6) opens allowlisted https pages in the browser and denies the window.
          onOpenInstall={
            typeof bridge.openExternal === 'function' ? () => openVendorPage(bridge, engine.installUrl) : undefined
          }
          // navigator.clipboard is denied in Electron, so Copy goes through the preload (PR #34).
          onCopy={typeof bridge.copyText === 'function' ? bridge.copyText.bind(bridge) : undefined}
        />
      )}
    </div>
  );
}
