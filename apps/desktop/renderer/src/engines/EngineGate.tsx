import { useCallback, useEffect, useRef, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { useT } from '../i18n';
import { detectEngine, openVendorPage } from './api';
import { ENGINES, type EngineInfo } from './detect';
import { EngineConnect, type ConnectStatus } from './EngineConnect';

/**
 * engine.detect for one card: asks on mount, again on check(), and never lets a slower earlier
 * answer overwrite a newer one. Shared by the gate and the welcome's engine step (P5-F2).
 */
export function useEngineStatus(bridge: MajarraBridge): { status: ConnectStatus; check: () => void } {
  const [status, setStatus] = useState<ConnectStatus>({ kind: 'checking' });
  const latest = useRef(0);

  const ask = useCallback(() => {
    const ticket = ++latest.current;
    void detectEngine(bridge).then((next) => {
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
  return { status, check };
}

/** The install link opens through the preload hook when there is one (see EngineConnect). */
export function openInstallVia(bridge: MajarraBridge, engine: EngineInfo): (() => Promise<boolean>) | undefined {
  // Without a preload hook the link stays a plain target=_blank link: main's window-open
  // handler (P1-B6) opens allowlisted https pages in the browser and denies the window.
  return typeof bridge.openExternal === 'function' ? () => openVendorPage(bridge, engine.installUrl) : undefined;
}

/**
 * Connect screen in the main area (P1-F4b). Asks main for engine.detect on mount and on
 * "check again", and shows a strip with the way in until the engine is ready, then steps aside.
 * The first check draws nothing: most days the engine is ready, and a strip that comes and goes
 * would make Home jump at every start. It is still said to a screen reader.
 * aria-busy marks when an answer is pending, so tests and screenshots can wait for it.
 * Claude Code only for now; Codex joins with P3.
 */
export function EngineGate({ bridge }: { bridge: MajarraBridge }) {
  const engine = ENGINES.claude;
  const t = useT();
  const { status, check } = useEngineStatus(bridge);
  const [asked, setAsked] = useState(false);
  const ready = status.kind === 'detected' && status.result.state === 'ready';

  if (status.kind === 'checking' && !asked) {
    return (
      <div className="sr-only" data-testid="engine-gate" aria-busy="true">
        <p role="status">{t('engineChecking')}</p>
      </div>
    );
  }

  return (
    <div className="engine-gate" data-testid="engine-gate" aria-busy={status.kind === 'checking'}>
      {!ready && (
        <EngineConnect
          bridge={bridge}
          engine={engine}
          status={status}
          onRecheck={() => {
            setAsked(true);
            check();
          }}
          slim
          onOpenInstall={openInstallVia(bridge, engine)}
          // navigator.clipboard is denied in Electron, so Copy goes through the preload (PR #34).
          onCopy={typeof bridge.copyText === 'function' ? bridge.copyText.bind(bridge) : undefined}
        />
      )}
    </div>
  );
}
