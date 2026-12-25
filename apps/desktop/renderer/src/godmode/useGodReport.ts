import { useEffect, useState } from 'react';
import { listThreads, type MajarraBridge } from '../bridge';
import { getGodHistory, getGodReport, type GodSession } from './api';
import { useGodView } from './watch';

/** Past sessions looked through for the chat's last one. */
const LOOK_BACK = 10;

/** The chats a session that ended worked in. They change no more, so each is read once. */
const worked = new WeakMap<MajarraBridge, Map<string, ReadonlySet<string>>>();

async function chatsOf(bridge: MajarraBridge, sessionId: string): Promise<ReadonlySet<string>> {
  let known = worked.get(bridge);
  if (!known) worked.set(bridge, (known = new Map()));
  const before = known.get(sessionId);
  if (before) return before;
  const r = await getGodReport(bridge, sessionId);
  const report = r.ok ? r.value.report : null;
  if (!report) return new Set();
  const { scope } = report.session;
  const chats = new Set([...(scope.kind === 'chat' ? [scope.threadId] : []), ...report.entries.flatMap((e) => (e.threadId === null ? [] : [e.threadId]))]);
  if (report.ended !== null) known.set(sessionId, chats);
  return chats;
}

async function lastSessionOf(bridge: MajarraBridge, threadId: string): Promise<string | null> {
  const past = await getGodHistory(bridge, LOOK_BACK);
  for (const session of past.ok ? past.value : []) if ((await chatsOf(bridge, session.id)).has(threadId)) return session.id;
  return null;
}

/**
 * The God mode session whose report belongs in this chat's Plan tab, by id; null where there is none.
 * `newWith`: the bot of a chat that is not sent yet, which works under that bot's session already.
 */
export function useGodReport(bridge: MajarraBridge | null, threadId: string | null, newWith: string | null = null): string | null {
  const view = useGodView(threadId === null && newWith === null ? null : bridge);
  const [last, setLast] = useState<{ threadId: string; id: string | null; botId: string | null } | null>(null);

  useEffect(() => {
    if (!bridge || threadId === null) return undefined;
    let live = true;
    void Promise.all([lastSessionOf(bridge, threadId), listThreads(bridge)]).then(([id, threads]) => {
      const botId = (threads.ok && threads.threads.find((x) => x.id === threadId)?.botId) || null;
      if (live) setLast((was) => (was?.threadId === threadId && was.id !== null ? { ...was, botId } : { threadId, id, botId }));
    });
    return () => {
      live = false;
    };
  }, [bridge, threadId]);

  if (!bridge) return null;
  if (threadId === null) return view?.sessions.find(({ scope }) => scope.kind === 'bot' && scope.botId === newWith)?.id ?? null;
  const mine = last?.threadId === threadId ? last : null;
  const covers = ({ scope }: GodSession) => (scope.kind === 'chat' ? scope.threadId === threadId : mine?.botId === scope.botId);
  const on = view?.sessions.find(covers)?.id ?? null;
  // The one that is on is the chat's last one from now on, so its report stays when it ends.
  if (on !== null && mine?.id !== on) setLast({ threadId, id: on, botId: mine?.botId ?? null });
  return on ?? mine?.id ?? null;
}
