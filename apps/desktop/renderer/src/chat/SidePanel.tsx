import { useEffect, useRef, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { Message } from '../messages/Message';
import { WorkPanelSlot } from '../shell/WorkPanel';
import { useThisWorkPanel } from '../shell/workPanelStore';
import { WorkMark } from '../states/WorkMark';
import { HeldKey } from '../godmode/HeldKey';
import { askOnSide, endSideChat, isWriting, stopOnSide, useSideChat, writeSideDraft, type SideChat } from './sideChats';

export interface SidePanelProps {
  bridge: MajarraBridge;
  threadId: string;
  /** "Add to chat": puts an answer in the message box and sends nothing. */
  onAddToChat: (text: string) => void;
  /** The person ended the side chat. */
  onEnd?: (() => void) | undefined;
}

/** As main takes it. */
const QUESTION_MAX = 8_000;
const PROBLEM: Readonly<Record<Exclude<NonNullable<SideChat['problem']>, 'SECRET'>, MessageKey>> = {
  ENGINE: 'chatSideEngine',
  CAP: 'chatSideCap',
  ROOM: 'chatSideRoom',
  TWO_OPEN: 'chatSideTwo',
  FAILED: 'chatSideFailed',
};

/** The work panel's side chat. It renders its own `<WorkPanelSlot tab="side">`, and nothing while no side chat is open. */
export function SidePanel(props: SidePanelProps) {
  const chat = useSideChat(props.bridge, props.threadId);
  return chat ? (
    <WorkPanelSlot tab="side">
      <SideTalk {...props} chat={chat} />
    </WorkPanelSlot>
  ) : null;
}

function SideTalk({ bridge, threadId, onAddToChat, onEnd, chat }: SidePanelProps & { chat: SideChat }) {
  const t = useT();
  const panel = useThisWorkPanel();
  const box = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const [added, setAdded] = useState<number | null>(null);
  const writing = isWriting(chat);
  const shown = useRef(0);
  useEffect(() => {
    if (shown.current === chat.opened) return;
    shown.current = chat.opened;
    // Once the panel is on screen, and only a box that is on show can take the focus.
    requestAnimationFrame(() => box.current?.focus());
  }, [chat.opened]);
  const count = chat.turns.length;
  useEffect(() => {
    if (count > 0) end.current?.scrollIntoView?.({ block: 'nearest' });
  }, [count]);
  const ask = () => {
    if (!writing) void askOnSide(bridge, threadId, chat.draft.trim());
  };
  return (
    <section className="chat-side" aria-label={t('chatSideTab')}>
      <div className="chat-side-turns">
        {count === 0 && <p className="chat-side-intro">{t('chatSideIntro')}</p>}
        {chat.turns.map((turn, i) => (
          <div key={i} className="chat-side-turn">
            <div className="chat-row--user">
              <Message role="user" text={turn.question} />
            </div>
            {turn.answer !== '' && <Message role="assistant" text={turn.answer} streaming={turn.state === 'writing'} />}
            {turn.state === 'writing' && (
              <p className="run-line" role="status">
                <WorkMark state="working" className="run-line-mark" />
                <span className="run-line-text">{t('chatSideWriting')}</span>
              </p>
            )}
            {turn.state === 'broke' && (
              <p role="alert" className="chat-dialog-failed">
                {t('chatSideBroke')}
              </p>
            )}
            {turn.state !== 'writing' && turn.answer !== '' && (
              <button
                type="button"
                className="btn btn-small chat-side-add"
                onClick={() => {
                  setAdded(i);
                  onAddToChat(turn.answer);
                }}
              >
                <LineIcon name={added === i ? 'check' : 'plus'} size={16} />
                {t(added === i ? 'chatSideAdded' : 'chatSideAdd')}
              </button>
            )}
          </div>
        ))}
        <div ref={end} />
      </div>
      <div className="chat-side-foot">
        {chat.problem === 'SECRET' ? (
          <HeldKey onSendAsIs={() => void askOnSide(bridge, threadId, chat.draft.trim(), true)} />
        ) : (
          chat.problem && (
            <p role="alert" className="chat-side-problem">
              {t(PROBLEM[chat.problem])}
            </p>
          )
        )}
        <textarea
          ref={box}
          className="field chat-side-box"
          dir="auto"
          rows={2}
          maxLength={QUESTION_MAX}
          aria-label={t('chatSideBox')}
          placeholder={t('chatSideHolder')}
          value={chat.draft}
          onChange={(e) => writeSideDraft(bridge, threadId, e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            ask();
          }}
        />
        <div className="chat-side-acts">
          <button
            type="button"
            className="btn"
            onClick={() => {
              endSideChat(bridge, threadId);
              panel?.leave('side');
              onEnd?.();
            }}
          >
            {t('chatSideClose')}
          </button>
          {writing ? (
            <button type="button" className="btn" onClick={() => stopOnSide(bridge, chat)}>
              {t('chatSideStop')}
            </button>
          ) : (
            <button type="button" className="btn btn-primary" aria-disabled={chat.draft.trim() === ''} onClick={ask}>
              {t('chatSideAsk')}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
