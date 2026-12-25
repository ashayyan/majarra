import { useCallback, useEffect, useRef } from 'react';
import type { BotSummary, MajarraBridge } from '../bridge';
import { onAskBarDraft, onAskBarOpen } from '../askbar/api';
import { onDeepLink, takeDeepLink, type DeepLinkView } from '../links/deepLinks';
import type { Navigation } from './useNavigation';

/**
 * What reaches the window from outside it: the ask bar and `majarra://` links. None of them ever
 * sends: text waits in the composer for the person, so a hotkey or a link never starts a run.
 */
export function useArrivals(bridge: MajarraBridge | null, nav: Navigation, bots: readonly BotSummary[] | null, botsFailed: boolean): void {
  const { open, startDraft, showBrief } = nav;

  // P12-B1: text typed in the ask bar arrives as a new chat's draft.
  useEffect(() => (bridge ? onAskBarDraft(bridge, startDraft) : undefined), [bridge, startDraft]);
  // P12-B4: "Open in Majarra" from the bar shows the chat it started, with its answer.
  useEffect(() => (bridge ? onAskBarOpen(bridge, (threadId) => open({ threadId, focusComposer: true })) : undefined), [bridge, open]);

  // P12-I5: a link opens a bot's chat, a chat, the chat that holds a job, or a new chat with a draft.
  const known = useRef(bots);
  useEffect(() => {
    known.current = bots;
  }, [bots]);
  const openLink = useCallback(
    (link: DeepLinkView) => {
      if (link.kind === 'brief') return showBrief();
      if (link.kind === 'chat' || link.kind === 'job') return open({ threadId: link.threadId, focusComposer: true });
      // A bot Majarra does not have (deleted, or from another PC) opens a plain new chat instead.
      const bot = link.botId ? known.current?.find((b) => b.id === link.botId) : undefined;
      const draft = link.kind === 'new' ? link.text : undefined;
      open({
        threadId: null,
        focusComposer: true,
        ...(bot && { bot: { id: bot.id, name: bot.name } }),
        ...(draft !== undefined && { draft }),
      });
    },
    [open, showBrief],
  );
  useEffect(() => (bridge ? onDeepLink(bridge, openLink) : undefined), [bridge, openLink]);
  // The link that started Majarra waits in main until the bot list is here to name its bot.
  const botsKnown = bots !== null || botsFailed;
  useEffect(() => {
    if (!bridge || !botsKnown) return;
    void takeDeepLink(bridge).then((link) => {
      if (link) openLink(link);
    });
  }, [bridge, botsKnown, openLink]);
}
