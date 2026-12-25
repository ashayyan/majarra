import { useCallback, useEffect, useRef, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { APP_LANG, useT, type MessageKey } from '../i18n';
import { ChatDialog } from './ChatDialog';
import { compactChat, onChatChange, readContext, type ChatContext, type CompactStatus } from './essentialsApi';

/** From this much on, the composer says it too. */
const NEARLY_FULL = 80;
const COUNT = new Intl.NumberFormat(APP_LANG);
const COMPACTED: Readonly<Record<CompactStatus | 'failed', MessageKey>> = {
  started: 'chatCompactStarted',
  nothing: 'chatCompactNothing',
  busy: 'chatCompactBusy',
  unavailable: 'chatCompactNone',
  failed: 'chatCompactFailed',
};

export interface RoomLeft {
  context: ChatContext | null;
  /** How full it is, of a hundred. Null: nobody knows, and nobody guesses. */
  percent: number | null;
  /** Sums the older messages up, and answers what came of it. */
  compact: () => Promise<MessageKey>;
}

/** How much of the chat its engine still holds, read again after each reply and each time main says so. */
export function useRoomLeft(bridge: MajarraBridge | null, threadId: string | null, running: boolean): RoomLeft {
  const [known, setKnown] = useState<{ threadId: string; context: ChatContext } | null>(null);
  const asks = useRef(0);
  const read = useCallback(() => {
    if (!bridge || threadId === null) return;
    const mine = ++asks.current;
    void readContext(bridge, threadId).then((r) => {
      if (r.ok && mine === asks.current) setKnown({ threadId, context: r.data });
    });
  }, [bridge, threadId]);
  useEffect(() => {
    if (!running) read();
  }, [running, read]);
  useEffect(() => {
    if (!bridge || threadId === null) return undefined;
    return onChatChange(bridge, (change) => {
      if (change.threadId === threadId && change.what === 'context') read();
    });
  }, [bridge, threadId, read]);
  const context = known?.threadId === threadId ? known.context : null;
  return {
    context,
    percent: context && context.usedTokens !== null && context.windowTokens !== null ? Math.min(100, Math.floor((context.usedTokens / context.windowTokens) * 100)) : null,
    compact: async () => {
      if (!bridge || threadId === null) return COMPACTED.failed;
      const r = await compactChat(bridge, threadId);
      return COMPACTED[r.ok ? r.data : 'failed'];
    },
  };
}

/** On the composer once there is little room left; a press says more. */
export function RoomChip({ room, onOpen }: { room: RoomLeft; onOpen: () => void }) {
  const t = useT();
  if (room.percent === null || room.percent < NEARLY_FULL) return null;
  return (
    <button type="button" className="chip chat-room-chip" aria-haspopup="dialog" title={t('chatRoom')} onClick={onOpen}>
      {fillTemplate(t('chatRoomFull'), { percent: `${String(room.percent)}%` })}
    </button>
  );
}

/** How much of the chat fits, and the way to make room. */
export function RoomDialog({ room, onClose }: { room: RoomLeft; onClose: () => void }) {
  const t = useT();
  const { context, percent } = room;
  const [said, setSaid] = useState<MessageKey | null>(null);
  const busy = context?.compacting === true;
  const used = context?.usedTokens ?? null;
  const words =
    context === null || used === null
      ? t('chatRoomNone')
      : fillTemplate(t(context.windowTokens === null ? 'chatRoomUnknown' : 'chatRoomUsed'), { used: COUNT.format(used), total: COUNT.format(context.windowTokens ?? 0) });
  return (
    <ChatDialog
      title={t('chatRoom')}
      onClose={onClose}
      foot={
        <button type="button" className="btn btn-primary" aria-disabled={busy} onClick={() => !busy && void room.compact().then(setSaid)}>
          {t(busy ? 'chatCompacting' : 'chatCompact')}
        </button>
      }
    >
      {percent !== null && (
        <div className="chat-room-meter" role="meter" aria-label={t('chatRoom')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={words}>
          <span style={{ inlineSize: `${String(percent)}%` }} />
        </div>
      )}
      <p>{words}</p>
      {context !== null && context.summed > 0 && <p>{fillTemplate(t('chatRoomSummed'), { n: COUNT.format(context.summed) })}</p>}
      <p className="field-hint">{t('chatRoomWhy')}</p>
      <p role="status" className="chat-room-said">
        {said && t(said)}
      </p>
    </ChatDialog>
  );
}
