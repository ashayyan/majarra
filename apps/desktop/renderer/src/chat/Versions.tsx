import type { ThreadSummary } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';

/** The chats made from one another, oldest first: each one is a version of the same talk. None: the chat stands alone. */
export function versionsOf(threads: readonly ThreadSummary[], id: string | null): readonly string[] {
  const byId = new Map(threads.map((x) => [x.id, x]));
  /** Where a chat's line of copies begins. The first chat may be deleted; a loop ends where it closes. */
  const root = (from: string): string => {
    const seen = new Set<string>();
    let at = from;
    for (let up = byId.get(at)?.forkedFrom?.threadId; up !== undefined && !seen.has(up); up = byId.get(at)?.forkedFrom?.threadId) {
      seen.add(at);
      at = up;
    }
    return seen.size > 0 && byId.get(at)?.forkedFrom ? ([...seen, at].sort()[0] ?? at) : at;
  };
  if (id === null || !byId.has(id)) return [];
  const mine = root(id);
  const family = threads.filter((x) => root(x.id) === mine).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return family.length > 1 ? family.map((x) => x.id) : [];
}

/** Which version of the talk is on screen, and the way to the ones beside it. */
export function Versions({ ids, threadId, onOpen }: { ids: readonly string[]; threadId: string; onOpen: (threadId: string) => void }) {
  const t = useT();
  const at = ids.indexOf(threadId);
  if (at < 0) return null;
  const step = (to: string | undefined, name: string, side: 'back' | 'on') => (
    <button type="button" className="btn btn-icon btn-small" data-side={side} aria-label={name} title={name} disabled={to === undefined} onClick={() => to !== undefined && onOpen(to)}>
      <LineIcon name="chevron" size={16} />
    </button>
  );
  return (
    <div role="group" aria-label={t('chatVersions')} className="chat-versions">
      {step(ids[at - 1], t('chatVersionBefore'), 'back')}
      <span>{fillTemplate(t('chatVersion'), { n: String(at + 1), total: String(ids.length) })}</span>
      {step(ids[at + 1], t('chatVersionNext'), 'on')}
    </div>
  );
}
