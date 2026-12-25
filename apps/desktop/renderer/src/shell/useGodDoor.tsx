import { useRef, useState, type ReactNode } from 'react';
import type { MajarraBridge } from '../bridge';
import { createThread } from '../chat/api';
import { picksPayload } from '../chat/ChatPicks';
import { deleteChat } from '../chat/essentialsApi';
import type { GodDoor } from '../godmode/door';
import { GodModeScreen } from '../godmode/GodModeScreen';
import { useT } from '../i18n';
import { composerWords, focusComposer } from '../keymap/useKeymap';
import { SuhailNote } from '../states/SuhailNote';
import { useNoticesShown } from './NoticeTray';
import type { OpenChat } from './useNavigation';

interface GodDoorOptions {
  bridge: MajarraBridge | null;
  /** The chat on screen, for which it is turned on. Null: a chat of its own, as from a room or a screen. */
  chat: Pick<OpenChat, 'threadId' | 'bot'> | null;
  /** The bot of the chat on screen. */
  botId: string | null;
  /** It is on, in this chat. `draft`: what was written before the chat was there. */
  onOn: (threadId: string, draft?: string) => void;
}

/**
 * The way to God mode from the search and from "When to ask" (App hosts it over everything). It
 * belongs to a saved chat, so a chat that is not sent yet is made for the form, and goes again
 * unless God mode is turned on.
 */
export function useGodDoor({ bridge, chat, botId, onOn }: GodDoorOptions): { open: GodDoor | null; form: ReactNode; notice: ReactNode } {
  const [asked, setAsked] = useState<{ threadId: string; botId: string | null; made: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  /** What had the focus; the search is gone by the time the form closes. */
  const from = useRef<HTMLElement | null>(null);
  const on = useRef(false);
  const busy = useRef(false);
  const t = useT();

  const open: GodDoor = (mode = null) => {
    if (!bridge || busy.current) return;
    from.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    on.current = false;
    setFailed(false);
    if (chat?.threadId) return setAsked({ threadId: chat.threadId, botId, made: false });
    busy.current = true;
    const bot = chat?.bot?.id ?? null;
    void createThread(bridge, t('logKindGod'), bot ?? undefined, picksPayload({ mode, choice: { engine: null, model: '', effort: null } }, bot !== null)).then((made) => {
      busy.current = false;
      if (made.ok) setAsked({ threadId: made.threadId, botId: bot, made: true });
      else setFailed(true);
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
      onClose={() => {
        setAsked(null);
        if (on.current && asked.made) return onOn(asked.threadId, chat ? composerWords() : undefined);
        if (asked.made) void deleteChat(bridge, asked.threadId, false);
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
