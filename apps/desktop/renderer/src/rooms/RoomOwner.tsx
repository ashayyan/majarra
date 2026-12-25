import { useEffect, useRef, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { PickMenu } from '../chat/PickMenu';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { getRoomOwner, setRoomOwner, type RoomOwnerView } from './api';
import type { Speaker } from './RoomSky';

interface RoomOwnerProps {
  bridge: MajarraBridge;
  threadId: string;
  members: readonly Speaker[];
  /** The member's name, or the "left the room" words for one that is gone. */
  nameOf: (botId: string) => string;
  /**
   * The owner main reports, so the row marks it and untagged messages are shown going there.
   * Keep it stable (a state setter): a new one reloads the owner.
   */
  onOwner: (botId: string | null) => void;
}

/**
 * Who owns a room chat's work (P12-H3): one member, the room's lead until someone hands it on.
 * Untagged messages go to the owner. Each hand-on is kept, and the newest is said in the pick's menu.
 * Main without the setting (an older main, a test host) shows nothing.
 */
export function RoomOwner({ bridge, threadId, members, nameOf, onOwner }: RoomOwnerProps) {
  const t = useT();
  // Kept with the chat it belongs to, so another chat never shows this one's owner.
  const [loaded, setLoaded] = useState<RoomOwnerView | null>(null);
  const busy = useRef(false);
  // The chat whose owner was changed here: only then is the change said out loud.
  const [moved, setMoved] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const view = loaded && loaded.threadId === threadId ? loaded : null;

  useEffect(() => {
    let alive = true;
    void getRoomOwner(bridge, threadId).then((result) => {
      if (!alive || !result.ok) return;
      setLoaded(result.value);
      onOwner(result.value.ownerBotId);
    });
    return () => {
      alive = false;
    };
  }, [bridge, threadId, onOwner]);

  if (!view || view.ownerBotId === null) return null;

  const change = async (botId: string) => {
    if (busy.current) return;
    busy.current = true;
    const result = await setRoomOwner(bridge, threadId, botId);
    busy.current = false;
    if (!result.ok) {
      setFailed(threadId);
      return;
    }
    setFailed(null);
    setMoved(threadId);
    setLoaded(result.value);
    onOwner(result.value.ownerBotId);
  };

  const latest = view.log[0];
  const handed =
    latest &&
    (latest.fromBotId === null
      ? fillTemplate(t('roomOwnerSet'), { to: nameOf(latest.toBotId) })
      : fillTemplate(t('roomOwnerMoved'), { from: nameOf(latest.fromBotId), to: nameOf(latest.toBotId) }));
  return (
    <>
      <PickMenu
        name={t('roomOwnerLabel')}
        words={fillTemplate(t('roomOwnerIs'), { name: nameOf(view.ownerBotId) })}
        current={nameOf(view.ownerBotId)}
        value={view.ownerBotId}
        options={members.map((m) => ({ value: m.id, label: m.name }))}
        onPick={(botId) => void change(botId)}
        align="end"
        note={
          <>
            <p>{t('roomOwnerHint')}</p>
            {handed && <p>{handed}</p>}
          </>
        }
      />
      <span className="sr-only" role="status">
        {moved === threadId ? handed : ''}
      </span>
      {failed === threadId && (
        <p className="connections-error" role="alert">
          {t('roomOwnerFailed')}
        </p>
      )}
    </>
  );
}
