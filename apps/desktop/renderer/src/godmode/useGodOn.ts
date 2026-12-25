import type { MajarraBridge } from '../bridge';
import { useGodView } from './watch';

/** Whether God mode is on for this chat, or for the bot whose chat it is. */
export function useGodOn(bridge: MajarraBridge | null, threadId: string | null, botId: string | null): boolean {
  const view = useGodView(bridge);
  return view?.sessions.some(({ scope }) => (scope.kind === 'chat' ? scope.threadId === threadId : scope.botId === botId)) ?? false;
}
