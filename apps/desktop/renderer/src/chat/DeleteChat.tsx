import { useEffect, useState } from 'react';
import type { MajarraBridge, ThreadSummary } from '../bridge';
import { BotTitle } from '../bots/BotTitle';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { pluralKey } from '../i18n/plural';
import { Sheet } from '../states/Sheet';
import { deleteChat, deleteInfo, type DeleteInfo } from './essentialsApi';

/** What goes with the chat, the losses first. */
function goesWithIt(info: DeleteInfo, t: (key: MessageKey) => string): { id: string; words: string; bad?: boolean }[] {
  return [
    ...(info.copy?.unsaved ? [{ id: 'copy', words: t('chatDeleteUnsaved'), bad: true }] : []),
    ...(info.running ? [{ id: 'running', words: t('chatDeleteRunning') }] : []),
    ...(info.copy && !info.copy.unsaved ? [{ id: 'copy', words: t('chatDeleteCopy') }] : []),
    ...(info.helpers > 0
      ? [{ id: 'helpers', words: fillTemplate(t(pluralKey(info.helpers, { one: 'chatDeleteHelper', other: 'chatDeleteHelpers' })), { count: String(info.helpers) }) }]
      : []),
    ...(info.routine !== null ? [{ id: 'routine', words: fillTemplate(t('chatDeleteRoutine'), { name: `\u2068${info.routine}\u2069` }) }] : []),
  ];
}

interface DeleteChatProps {
  bridge: MajarraBridge;
  thread: Pick<ThreadSummary, 'id' | 'title'>;
  onClose: () => void;
  onDeleted: (threadIds: readonly string[], undoMs: number) => void;
}

/** Asks once before a chat goes, with what goes with it and what stays. */
export function DeleteChat({ bridge, thread, onClose, onDeleted }: DeleteChatProps) {
  const t = useT();
  const [info, setInfo] = useState<DeleteInfo | 'unknown' | null>(null);
  const [forget, setForget] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    void deleteInfo(bridge, thread.id).then((r) => {
      if (live) setInfo(r.ok ? r.data : 'unknown');
    });
    return () => {
      live = false;
    };
  }, [bridge, thread.id]);

  const go = async () => {
    setBusy(true);
    setFailed(false);
    const r = await deleteChat(bridge, thread.id, forget);
    if (r.ok) return onDeleted(r.data.threadIds, r.data.undoMs);
    setBusy(false);
    setFailed(true);
  };
  const known = info !== null && info !== 'unknown' ? info : null;
  const lines = known ? goesWithIt(known, t) : [];

  return (
    <Sheet
      small
      title={<BotTitle template={t('chatDeleteTitle')} name={thread.title} />}
      onClose={onClose}
      foot={
        <>
          <button type="button" className="btn" data-first="" onClick={onClose}>
            {t('chatDeleteNo')}
          </button>
          <button type="button" className="btn btn-bad-fill" disabled={info === null || busy} onClick={() => void go()}>
            {t('chatDeleteYes')}
          </button>
        </>
      }
    >
      <p>{t('chatDeleteGoes')}</p>
      <div role="status">
        {info === null && <p className="field-hint">{t('chatDeleteLooking')}</p>}
        {info === 'unknown' && <p>{t('chatDeleteUnknown')}</p>}
        {lines.length > 0 && (
          <ul className="chat-goes">
            {lines.map((line) => (
              <li key={line.id} data-bad={line.bad}>
                {line.words}
              </li>
            ))}
          </ul>
        )}
      </div>
      {known && known.facts > 0 && (
        <label className="check chat-dialog-check">
          <input type="checkbox" checked={forget} onChange={(e) => setForget(e.target.checked)} />
          {fillTemplate(t(pluralKey(known.facts, { one: 'chatDeleteFact', other: 'chatDeleteFacts' })), { count: String(known.facts) })}
        </label>
      )}
      <p className="field-hint">{t('chatDeleteStays')}</p>
      <p>{t('chatDeleteUndo')}</p>
      {failed && (
        <p role="alert" className="chat-dialog-failed">
          {t('chatDeleteFailed')}
        </p>
      )}
    </Sheet>
  );
}
