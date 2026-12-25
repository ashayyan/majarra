import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BOT_ENGINE_CHOICES, type BotEngineChoice, type MajarraBridge } from '../bridge';
import { useLocalStore } from '../shell/localStore';
import { readEngineFacts } from '../teams/engineFacts';
import { keptModels, modelOptions, type ModelChoice, type ModelOption } from './modelChoice';

/** What a chat can run on. The engines that are ready are asked for by `look`, when the choices come on screen. */
export function useModelOptions(bridge: MajarraBridge | null, botId: string | null, now: ModelChoice): { options: ModelOption[]; ready: readonly BotEngineChoice[]; look: () => void } {
  const kept = useLocalStore(keptModels);
  const [ready, setReady] = useState<readonly BotEngineChoice[]>([]);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const look = useCallback(() => {
    if (!bridge) return;
    void readEngineFacts(bridge, botId ?? '').then((facts) => {
      if (live.current) setReady(BOT_ENGINE_CHOICES.filter((e) => facts[e].state === 'ready' && facts[e].allowed));
    });
  }, [bridge, botId]);
  const options = useMemo(() => modelOptions({ now, kept, ready, forBot: botId !== null }), [now, kept, ready, botId]);
  return { options, ready, look };
}
