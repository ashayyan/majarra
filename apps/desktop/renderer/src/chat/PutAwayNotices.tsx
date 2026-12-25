import { useEffect, useRef, useState } from 'react';
import { BotTitle } from '../bots/BotTitle';
import type { MajarraBridge, ThreadSummary } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { LineIcon, type LineIconName } from '../icons/LineIcon';
import { SuhailNote } from '../states/SuhailNote';
import { useNoticesShown } from '../shell/NoticeTray';
import { archiveChat, restoreChat } from './essentialsApi';
import { dropPutAway, tellPutAway, usePutAway, type PutAway } from './putAway';

/** `line`: one line with its buttons at its end, so the list it stands under keeps its rows. */
const WORDS: Record<PutAway['kind'], { words: MessageKey; icon: LineIconName; line?: true }> = {
  deleted: { words: 'chatGoneDeleted', icon: 'trash', line: true },
  archived: { words: 'chatGoneArchived', icon: 'archive', line: true },
  saved: { words: 'chatSaved', icon: 'check' },
  failed: { words: 'chatChangeFailed', icon: 'warning' },
  late: { words: 'chatGoneLate', icon: 'info' },
};

interface PutAwayNoticesProps {
  bridge: MajarraBridge;
  threads: readonly ThreadSummary[];
  /** A chat came back: the lists are read again. */
  onBack: (threadId: string) => void;
}

/** A chat that was deleted or archived, with Undo, in the notices' tray. What is brought back takes the focus in the list. */
export function PutAwayNotices({ bridge, threads, onBack }: PutAwayNoticesProps) {
  const t = useT();
  const list = usePutAway(bridge);
  const [back, setBack] = useState<string | null>(null);
  const busy = useRef(false);

  const next = Math.min(...list.map((x) => x.until ?? Infinity));
  useEffect(() => {
    if (next === Infinity) return;
    const timer = setTimeout(() => list.filter((x) => x.until === next).forEach((x) => dropPutAway(bridge, x.threadId)), Math.max(0, next - Date.now()));
    return () => clearTimeout(timer);
  }, [bridge, list, next]);

  // A chat that is in the list again, because something was written in it, has nothing left to undo.
  const left = useRef<readonly string[]>([]);
  useEffect(() => {
    const away = list.filter((x) => x.kind === 'deleted' || x.kind === 'archived').map((x) => x.threadId);
    const here = away.filter((id) => threads.some((x) => x.id === id));
    const again = here.filter((id) => left.current.includes(id));
    left.current = away.filter((id) => !here.includes(id));
    for (const id of again) dropPutAway(bridge, id);
  }, [bridge, list, threads]);

  const listed = back !== null && threads.some((x) => x.id === back);
  useEffect(() => {
    if (!listed) return;
    document.querySelector<HTMLElement>(`[data-thread="${CSS.escape(back ?? '')}"]`)?.focus();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setBack(null);
  }, [listed, back]);

  const undo = async (line: PutAway) => {
    if (busy.current) return;
    busy.current = true;
    const r = line.kind === 'deleted' ? await restoreChat(bridge, line.threadId) : await archiveChat(bridge, line.threadId, false);
    busy.current = false;
    if (!r.ok) return tellPutAway(bridge, line.kind === 'deleted' ? 'late' : 'failed', { id: line.threadId, title: line.name });
    dropPutAway(bridge, line.threadId);
    setBack(line.threadId);
    onBack(line.threadId);
  };

  const shown = useNoticesShown('chats', list.length);
  if (shown === 0) return null;
  return (
    <section className="routine-notices" aria-label={t('chatGoneLabel')}>
      {list.slice(0, shown).map((line) => (
        <div key={`${line.threadId}-${line.kind}`} className="routine-notice" data-line={WORDS[line.kind].line}>
          <SuhailNote
            tone="notice"
            icon={WORDS[line.kind].icon}
            action={
              <span className="routine-notice-actions">
                {(line.kind === 'deleted' || line.kind === 'archived') && (
                  <button type="button" className="btn btn-small" aria-label={fillTemplate(t('chatGoneUndoOne'), { name: line.name })} onClick={() => void undo(line)}>
                    {t('chatGoneUndo')}
                  </button>
                )}
                {WORDS[line.kind].line ? (
                  <button type="button" className="btn btn-icon btn-small" aria-label={t('chatGoneDismiss')} title={t('chatGoneDismiss')} onClick={() => dropPutAway(bridge, line.threadId)}>
                    <LineIcon name="close" size={16} />
                  </button>
                ) : (
                  <button type="button" className="btn btn-quiet btn-small" onClick={() => dropPutAway(bridge, line.threadId)}>
                    {t('chatGoneDismiss')}
                  </button>
                )}
              </span>
            }
          >
            <p className="suhail-note-text" title={line.name}>
              <BotTitle template={t(WORDS[line.kind].words)} name={line.name} />
            </p>
          </SuhailNote>
        </div>
      ))}
    </section>
  );
}
