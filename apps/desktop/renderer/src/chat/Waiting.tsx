import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { QUEUE_MAX_PER_THREAD, type MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { SENT_ID } from './chatState';
import { CHAT_READY } from './ready';
import { HELD } from '../godmode/HeldKey';
import type { SetWords } from './keptWords';
import { PastedKeyNotice } from '../godmode/PastedKeyNotice';
import { editWaiting, queueMessage, removeWaiting, sendNextWaiting, steerMessage, type WaitingMessage } from './queue';
import type { ChatRun } from './useChatRun';

export interface WaitingQueue {
  /** What came of the last press, under the list. */
  note: string | null;
  /** Main found a key in the box's words, which went nowhere, and which way they were to go. */
  held: 'queue' | 'steer' | null;
  /** The words in the box go another way now: nothing is held any more. */
  letGo: () => void;
  /** `secretOk`: the person read that the words hold a key and wants them to go as they are. */
  queue: (secretOk?: boolean) => Promise<void>;
  steer: (secretOk?: boolean) => Promise<void>;
  remove: (item: WaitingMessage) => Promise<void>;
  /** `secret`: main found one in the new words, and `secretOk` sends them as they are. */
  edit: (item: WaitingMessage, text: string, secretOk: boolean) => Promise<'done' | 'secret' | 'failed'>;
  sendNext: () => Promise<void>;
}

interface QueueInput {
  bridge: MajarraBridge | null;
  chat: ChatRun;
  draft: string;
  setDraft: SetWords;
  canQueue: boolean;
  boxRef: RefObject<HTMLTextAreaElement | null>;
  toEnd: () => void;
}

/** P7-B1: messages written while the bot answers. Main keeps them and sends each after the reply before it. */
export function useQueue({ bridge, chat, draft, setDraft, canQueue, boxRef, toEnd }: QueueInput): WaitingQueue {
  const t = useT();
  const { state, dispatch } = chat;
  const [note, setQueueNote] = useState<string | null>(null);
  const [held, setHeld] = useState<WaitingQueue['held']>(null);
  const running = state.run !== null;
  /** The words are in the box again, with why they went nowhere. */
  const giveBack = (text: string, code: string, way: 'queue' | 'steer') => {
    setDraft((now) => (now === '' ? text : now), code === HELD);
    if (code === HELD) setHeld(way);
    else setQueueNote(t('chatQueueFailed'));
  };

  const queueDraft = async (secretOk = false) => {
    if (!bridge || !canQueue || !state.threadId) return;
    const text = draft;
    setDraft(() => '');
    setQueueNote(null);
    setHeld(null);
    boxRef.current?.focus();
    const r = await queueMessage(bridge, state.threadId, text, secretOk);
    if (!r.ok) return giveBack(text, r.code, 'queue');
    if (r.data.full) {
      setDraft((now) => (now === '' ? text : now));
      setQueueNote(fillTemplate(t('chatQueueFull'), { count: String(QUEUE_MAX_PER_THREAD) }));
      dispatch({ type: 'waiting', waiting: r.data.waiting });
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
  const steerDraft = async (secretOk = false) => {
    if (!bridge || !canQueue || !state.threadId) return;
    const text = draft;
    setDraft(() => '');
    setQueueNote(null);
    setHeld(null);
    boxRef.current?.focus();
    const r = await steerMessage(bridge, state.threadId, text, secretOk);
    const putBack = () => setDraft((now) => (now === '' ? text : now));
    if (!r.ok) return giveBack(text, r.code, 'steer');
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

  const editQueued: WaitingQueue['edit'] = async (item, text, secretOk) => {
    if (!bridge || !state.threadId) return 'failed';
    setQueueNote(null);
    const r = await editWaiting(bridge, state.threadId, item.id, text, secretOk);
    if (r.ok) {
      dispatch({ type: 'waiting', waiting: r.data });
      return 'done';
    }
    if (r.code === HELD) return 'secret';
    if (r.code !== 'NOT_FOUND') {
      setQueueNote(t('chatQueueFailed'));
      return 'failed';
    }
    // It went out with its old words: the new ones are not lost.
    setDraft((now) => (now.trim() === '' ? text : `${now.trimEnd()}\n\n${text}`));
    setQueueNote(t('chatQueueEditGone'));
    boxRef.current?.focus();
    return 'done';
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

  return { note, held, letGo: () => setHeld(null), queue: queueDraft, steer: steerDraft, remove: removeQueued, edit: editQueued, sendNext: sendNextQueued };
}

const REFUSED = { needs_you: 'chatQueueNeedsYou', cap: 'chatQueueCap', failed: 'chatQueueRefused' } as const;

/** The messages that wait, over the words in the composer. */
export function WaitingList({ bridge, waiting, running, held, queue }: { bridge: MajarraBridge; waiting: readonly WaitingMessage[]; running: boolean; held: boolean; queue: WaitingQueue }) {
  const t = useT();
  const id = useId();
  const [editing, setEditing] = useState<string | null>(null);
  const refused = running ? undefined : waiting.find((w) => w.refused)?.refused;
  return (
    <>
      {waiting.length > 0 && (
        <section className="chat-waiting" data-testid="chat-queue" aria-labelledby={`${id}-queue`}>
          <p id={`${id}-queue`} className="small">
            {fillTemplate(t('chatQueueTitle'), { count: String(waiting.length) })}
          </p>
          {waiting.some((w) => w.held) && <p className="muted small">{t('chatQueueFromCopy')}</p>}
          {waiting.some((w) => !w.held) && <p className="muted small">{t(refused ? REFUSED[refused] : held ? 'chatQueueHeld' : 'chatQueueHint')}</p>}
          <ol>
            {waiting.map((w) => (
              <li key={w.id}>
                {editing === w.id ? (
                  <EditWaiting bridge={bridge} item={w} queue={queue} onDone={() => setEditing(null)} />
                ) : (
                  <bdi className="chat-waiting-text" dir="auto">
                    {w.text}
                  </bdi>
                )}
                {CHAT_READY && editing !== w.id && !w.id.startsWith(SENT_ID) && (
                  <button type="button" className="btn btn-small" aria-label={fillTemplate(t('chatQueueEditOne'), { text: w.text.slice(0, 60) })} onClick={() => setEditing(w.id)}>
                    {t('chatEdit')}
                  </button>
                )}
                {editing !== w.id && !w.id.startsWith(SENT_ID) && (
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

/** New words for a message that waits: Enter saves, Escape keeps the old ones. */
function EditWaiting({ bridge, item, queue, onDone }: { bridge: MajarraBridge; item: WaitingMessage; queue: WaitingQueue; onDone: () => void }) {
  const t = useT();
  const [text, setText] = useState(item.text);
  const [secret, setSecret] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    box.current?.focus();
    box.current?.setSelectionRange(item.text.length, item.text.length);
  }, [item.text]);
  const save = async (secretOk: boolean) => {
    if (text.trim() === '') return;
    if (text === item.text) return onDone();
    setSecret(false);
    const r = await queue.edit(item, text, secretOk);
    setSecret(r === 'secret');
    if (r === 'done') onDone();
  };
  return (
    <div className="chat-waiting-edit">
      <textarea
        ref={box}
        className="field"
        dir="auto"
        rows={2}
        aria-label={t('chatQueueEditLabel')}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            void save(false);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onDone();
          }
        }}
      />
      <PastedKeyNotice bridge={bridge} draft={text} setDraft={setText} refused={secret} onSendAsIs={() => void save(true)} />
      <div className="chat-waiting-acts">
        <button type="button" className="btn btn-small" onClick={onDone}>
          {t('chatQueueEditCancel')}
        </button>
        <button type="button" className="btn btn-small" disabled={text.trim() === ''} onClick={() => void save(false)}>
          {t('chatQueueEditSave')}
        </button>
      </div>
    </div>
  );
}
