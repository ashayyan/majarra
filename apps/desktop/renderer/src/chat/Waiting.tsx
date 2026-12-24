import { useId, useState, type RefObject } from 'react';
import { QUEUE_MAX_PER_THREAD, type MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { SENT_ID } from './chatState';
import { queueMessage, removeWaiting, sendNextWaiting, steerMessage, type WaitingMessage } from './queue';
import type { ChatRun } from './useChatRun';

export interface WaitingQueue {
  /** What came of the last press, under the list. */
  note: string | null;
  queue: () => Promise<void>;
  steer: () => Promise<void>;
  remove: (item: WaitingMessage) => Promise<void>;
  sendNext: () => Promise<void>;
}

interface QueueInput {
  bridge: MajarraBridge | null;
  chat: ChatRun;
  draft: string;
  setDraft: (change: (now: string) => string) => void;
  canQueue: boolean;
  boxRef: RefObject<HTMLTextAreaElement | null>;
  toEnd: () => void;
}

/** P7-B1: messages written while the bot answers. Main keeps them and sends each after the reply before it. */
export function useQueue({ bridge, chat, draft, setDraft, canQueue, boxRef, toEnd }: QueueInput): WaitingQueue {
  const t = useT();
  const { state, dispatch } = chat;
  const [note, setQueueNote] = useState<string | null>(null);
  const running = state.run !== null;

  const queueDraft = async () => {
    if (!bridge || !canQueue || !state.threadId) return;
    const text = draft;
    setDraft(() => '');
    setQueueNote(null);
    boxRef.current?.focus();
    const r = await queueMessage(bridge, state.threadId, text);
    if (!r.ok || r.data.full) {
      setDraft((now) => (now === '' ? text : now));
      setQueueNote(r.ok ? fillTemplate(t('chatQueueFull'), { count: String(QUEUE_MAX_PER_THREAD) }) : t('chatQueueFailed'));
      if (r.ok) dispatch({ type: 'waiting', waiting: r.data.waiting });
      return;
    }
    dispatch({ type: 'waiting', waiting: r.data.waiting });
    // Main had already finished the run and sent the message at once: show it going out.
    if (r.data.runId !== null) dispatch({ type: 'queuedSent', localId: `${SENT_ID}${r.data.runId}`, text, at: performance.now() });
  };

  /**
   * P7-B1 steering: the box's words go to the live run as a note it reads at its next step,
   * without stopping. An engine that cannot take one mid-run gets it through the queue (and the
   * view says so); while an approval waits nothing is done and the words stay in the box.
   */
  const steerDraft = async () => {
    if (!bridge || !canQueue || !state.threadId) return;
    const text = draft;
    setDraft(() => '');
    setQueueNote(null);
    boxRef.current?.focus();
    const r = await steerMessage(bridge, state.threadId, text);
    const putBack = () => setDraft((now) => (now === '' ? text : now));
    if (!r.ok) {
      putBack();
      setQueueNote(t('chatQueueFailed'));
      return;
    }
    dispatch({ type: 'waiting', waiting: r.data.waiting });
    switch (r.data.outcome) {
      case 'steered':
        dispatch({ type: 'steered', id: r.data.note.id, text: r.data.note.text });
        toEnd();
        return;
      case 'queued':
        setQueueNote(t(r.data.reason === 'engine' ? 'chatSteerEngine' : 'chatSteerEnding'));
        return;
      case 'sent':
        dispatch({ type: 'queuedSent', localId: `${SENT_ID}${r.data.runId}`, text, at: performance.now() });
        return;
      case 'approval_pending':
        putBack();
        setQueueNote(t('chatSteerApproval'));
        return;
      case 'full':
        putBack();
        setQueueNote(fillTemplate(t('chatQueueFull'), { count: String(QUEUE_MAX_PER_THREAD) }));
        return;
    }
  };

  const removeQueued = async (item: WaitingMessage) => {
    if (!bridge || !state.threadId) return;
    setQueueNote(null);
    const r = await removeWaiting(bridge, state.threadId, item.id);
    // The button is gone with the message: the next thing to do is write.
    boxRef.current?.focus();
    if (r.ok) dispatch({ type: 'waiting', waiting: r.data });
    else setQueueNote(t('chatQueueFailed'));
  };

  const sendNextQueued = async () => {
    const first = state.waiting[0];
    if (!bridge || !state.threadId || running || !first) return;
    setQueueNote(null);
    const r = await sendNextWaiting(bridge, state.threadId);
    if (!r.ok) {
      setQueueNote(t('chatQueueFailed'));
      return;
    }
    dispatch({ type: 'waiting', waiting: r.data.waiting });
    if (r.data.runId !== null) {
      dispatch({ type: 'queuedSent', localId: `${SENT_ID}${r.data.runId}`, text: first.text, at: performance.now() });
      toEnd();
    }
  };

  return { note, queue: queueDraft, steer: steerDraft, remove: removeQueued, sendNext: sendNextQueued };
}

/** The messages that wait, over the words in the composer. */
export function WaitingList({ waiting, running, held, queue }: { waiting: readonly WaitingMessage[]; running: boolean; held: boolean; queue: WaitingQueue }) {
  const t = useT();
  const id = useId();
  return (
    <>
      {waiting.length > 0 && (
        <section className="chat-waiting" data-testid="chat-queue" aria-labelledby={`${id}-queue`}>
          <p id={`${id}-queue`} className="small">
            {fillTemplate(t('chatQueueTitle'), { count: String(waiting.length) })}
          </p>
          {waiting.some((w) => w.held) && <p className="muted small">{t('chatQueueFromCopy')}</p>}
          {waiting.some((w) => !w.held) && <p className="muted small">{t(held ? 'chatQueueHeld' : 'chatQueueHint')}</p>}
          <ol>
            {waiting.map((w) => (
              <li key={w.id}>
                <bdi className="chat-waiting-text" dir="auto">
                  {w.text}
                </bdi>
                {!w.id.startsWith(SENT_ID) && (
                  <button
                    type="button"
                    className="btn btn-small"
                    aria-label={fillTemplate(t('chatQueueRemoveOne'), { text: w.text.slice(0, 60) })}
                    onClick={() => void queue.remove(w)}
                  >
                    {t('chatQueueRemove')}
                  </button>
                )}
              </li>
            ))}
          </ol>
          {!running && (
            <button type="button" className="btn" onClick={() => void queue.sendNext()}>
              {t('chatQueueSendNext')}
            </button>
          )}
        </section>
      )}
      {queue.note && (
        <p className="muted small" role="status">
          {queue.note}
        </p>
      )}
    </>
  );
}
