import { useRef, useState, type ReactNode, type RefObject } from 'react';
import type { MajarraBridge } from '../bridge';
import { createThread } from '../chat/api';
import { deleteChat, nameAfter } from '../chat/essentialsApi';
import type { ChatMaker, GodDoor, MadeChat } from '../godmode/door';
import { GodModeScreen } from '../godmode/GodModeScreen';
import { askForReport } from '../godmode/reportFocus';
import { useGodSession } from '../godmode/useGodOn';
import { useT } from '../i18n';
import { focusComposer } from '../keymap/useKeymap';
import { SuhailNote } from '../states/SuhailNote';
import { useNoticesShown } from './NoticeTray';
import type { OpenChat } from './useNavigation';

interface GodDoorOptions {
  bridge: MajarraBridge | null;
  /** The chat on screen, for which it is turned on. Null: a chat of its own, as from a room or a screen. */
  chat: Pick<OpenChat, 'threadId'> | null;
  /** Makes the chat on screen while it is not sent yet. */
  maker: RefObject<ChatMaker | null>;
  /** The bot of the chat on screen. */
  botId: string | null;
  /** It is on in a chat of its own, which is to open. */
  onOn: (threadId: string) => void;
  /** It is on already for the chat on screen: brings the part of the chat with its report on screen. */
  onReport: () => void;
}

/**
 * The way to God mode from the search and from "When to ask" (App hosts it over everything). It
 * belongs to a saved chat, so a chat that is not sent yet is made for the form, and goes again
 * unless God mode is turned on. Where it is on already, the way leads to its report.
 */
export function useGodDoor({ bridge, chat, maker, botId, onOn, onReport }: GodDoorOptions): { open: GodDoor | null; form: ReactNode; notice: ReactNode } {
  const [asked, setAsked] = useState<{ threadId: string; botId: string | null; made?: MadeChat } | null>(null);
  const [failed, setFailed] = useState(false);
  /** What had the focus; the search is gone by the time the form closes. */
  const from = useRef<HTMLElement | null>(null);
  const on = useRef(false);
  const busy = useRef(false);
  const t = useT();
  const session = useGodSession(chat ? bridge : null, chat?.threadId ?? null, botId);

  /** A chat with nothing picked for it, opened once God mode is on. */
  const ownChat: ChatMaker = async (title) => {
    if (!bridge) return null;
    const made = await createThread(bridge, title);
    return made.ok ? { threadId: made.threadId, keep: () => onOn(made.threadId), drop: () => undefined } : null;
  };
  const open: GodDoor = () => {
    if (!bridge || busy.current) return;
    // Turned on again it would be a new session, with an empty report over the steps that wait.
    if (session) {
      onReport();
      return askForReport(session.id);
    }
    from.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    on.current = false;
    setFailed(false);
    if (chat?.threadId) return setAsked({ threadId: chat.threadId, botId });
    busy.current = true;
    const make = (chat && maker.current) ?? ownChat;
    void make(t('logKindGod')).then((made) => {
      busy.current = false;
      if (made === null) setFailed(true);
      else if (made !== 'told') setAsked({ threadId: made.threadId, botId: chat ? botId : null, made });
    });
  };

  const form = bridge && asked && (
    <GodModeScreen
      bridge={bridge}
      threadId={asked.threadId}
      botId={asked.botId}
      onEnabled={() => {
        on.current = true;
      }}
      // Made before its goal was known, it is called God mode until now, as every other one.
      onGoal={asked.made && ((goal) => void nameAfter(bridge, asked.threadId, goal))}
      onClose={() => {
        setAsked(null);
        if (asked.made) {
          if (on.current) asked.made.keep();
          else {
            asked.made.drop();
            void deleteChat(bridge, asked.threadId, false);
          }
        }
        if (from.current?.isConnected && from.current !== document.body) from.current.focus();
        else focusComposer();
      }}
    />
  );
  return { open: bridge ? open : null, form, notice: <GodRefused shown={failed} onDismiss={() => setFailed(false)} /> };
}

/** The chat for it could not be made, so nothing is on. */
function GodRefused({ shown, onDismiss }: { shown: boolean; onDismiss: () => void }) {
  const t = useT();
  if (useNoticesShown('god', shown ? 1 : 0) === 0) return null;
  return (
    <SuhailNote
      action={
        <span className="notice-actions">
          <button type="button" className="btn btn-quiet btn-small" onClick={onDismiss}>
            {t('chatGoneDismiss')}
          </button>
        </span>
      }
    >
      <p className="suhail-note-text">{t('godFailed')}</p>
    </SuhailNote>
  );
}
