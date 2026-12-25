import { useEffect, useMemo, useState } from 'react';
import type { MajarraBridge, ThreadSummary } from '../bridge';
import { useT } from '../i18n';
import type { NeedsYou } from '../shell/needsYou';
import { getPlan, onChatChange } from './essentialsApi';
import type { PlanDraft } from './usePlanMode';

/** The chats whose plan draft waits for the person, one row each, for "Needs you". */
export function usePlanDrafts(bridge: MajarraBridge | null, threads: readonly ThreadSummary[]): readonly NeedsYou[] {
  const t = useT();
  const [drafts, setDrafts] = useState<ReadonlyMap<string, PlanDraft>>(new Map());
  // Only a chat in plan mode has a draft that waits. The list says which are; a push says when one changes.
  const planning = threads.flatMap((x) => (x.planMode ? [x.id] : [])).join(' ');
  useEffect(() => {
    if (!bridge) return undefined;
    let live = true;
    const read = (threadId: string) =>
      void getPlan(bridge, threadId).then((r) => {
        if (!live || !r.ok) return;
        const { on, plan } = r.data;
        setDrafts((was) => {
          const next = new Map(was);
          if (on && plan?.status === 'draft') next.set(threadId, plan);
          else next.delete(threadId);
          return next;
        });
      });
    for (const id of planning === '' ? [] : planning.split(' ')) read(id);
    const off = onChatChange(bridge, (change) => {
      if (change.what === 'plan') read(change.threadId);
    });
    return () => {
      live = false;
      off();
    };
  }, [bridge, planning]);
  return useMemo(
    () =>
      threads.flatMap((x): NeedsYou[] => {
        const draft = drafts.get(x.id);
        return draft ? [{ threadId: x.id, botId: x.botId ?? null, line: t('chatPlanWaits'), kind: 'plan', wait: 'plan', since: Date.parse(draft.createdAt) }] : [];
      }),
    [threads, drafts, t],
  );
}
