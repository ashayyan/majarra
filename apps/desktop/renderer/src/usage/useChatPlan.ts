import { useEffect, useState } from 'react';
import { listBots, type MajarraBridge } from '../bridge';
import { payerOf } from './engineKinds';

/** What a chat with no bot and no pick of its own runs on: main's default engine. */
const DEFAULT_ENGINE = 'claude';

/**
 * Whether this chat's runs cost the person nothing per run: true on a plan or on this PC, false on
 * the person's own API key, whose runs are the only ones that show money. The chat's own engine
 * comes first, then its bot's, read from main's list again when a run starts, since the bot may
 * have been edited. Undefined until main has said, so no amount shows before it is known to be a bill.
 */
export function useChatPlan(
  bridge: MajarraBridge | null,
  chat: { ready: boolean; engine: string | null; botId: string | null; running: boolean },
): boolean | undefined {
  const { ready, engine, botId, running } = chat;
  const [bot, setBot] = useState<{ id: string; engine: string | null } | null>(null);
  const ask = ready && engine === null ? botId : null;
  useEffect(() => {
    if (!bridge || ask === null) return;
    let live = true;
    void listBots(bridge).then((answer) => {
      if (live && answer.ok) setBot({ id: ask, engine: answer.bots.find((b) => b.id === ask)?.engine ?? null });
    });
    return () => {
      live = false;
    };
  }, [bridge, ask, running]);
  if (!ready) return undefined;
  const runsOn = engine ?? (botId === null ? DEFAULT_ENGINE : bot?.id === botId ? bot.engine : null);
  return runsOn === null ? undefined : payerOf(runsOn) !== 'key';
}
