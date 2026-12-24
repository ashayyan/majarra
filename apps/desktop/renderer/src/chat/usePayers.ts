import { useEffect, useState } from 'react';
import { listBots, type MajarraBridge } from '../bridge';
import { payerOf } from '../usage/engineKinds';

/**
 * Whether a bot in a room runs on the person's own API key: only then does its reply show a price.
 * A plain chat and a bot's own chat know it already (useChatPlan), so nothing is read for them.
 */
export function usePayers(bridge: MajarraBridge | null, room: boolean): (botId: string | undefined) => boolean {
  const [keyed, setKeyed] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    if (!bridge || !room) return undefined;
    let live = true;
    void listBots(bridge).then((r) => {
      if (live && r.ok) setKeyed(new Set(r.bots.filter((b) => payerOf(b.engine) === 'key').map((b) => b.id)));
    });
    return () => {
      live = false;
    };
  }, [bridge, room]);
  return (botId) => botId !== undefined && keyed.has(botId);
}
