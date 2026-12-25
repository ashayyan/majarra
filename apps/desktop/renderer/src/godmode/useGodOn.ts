import type { MajarraBridge } from '../bridge';
import type { GodSession } from './api';
import { useGodView } from './watch';

/** The God mode session this chat works under: its own, or that of the bot whose chat it is. Null: none is on. */
export function useGodSession(bridge: MajarraBridge | null, threadId: string | null, botId: string | null): GodSession | null {
  const view = useGodView(bridge);
  return view?.sessions.find(({ scope }) => (scope.kind === 'chat' ? scope.threadId === threadId : scope.botId === botId)) ?? null;
}

/** Whether God mode is on for this chat, or for the bot whose chat it is. */
export const useGodOn = (bridge: MajarraBridge | null, threadId: string | null, botId: string | null): boolean => useGodSession(bridge, threadId, botId) !== null;
