import { useEffect, useId, useState } from 'react';
import type { MajarraBridge } from '../bridge';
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
   * The owner main reports, so the header crowns it and untagged messages are shown going there.
   * Keep it stable (a state setter): a new one reloads the owner.
   */
  onOwner: (botId: string | null) => void;
}

/**
 * Who owns a room chat's work (P12-H3): one member, the room's lead until someone hands it on.
 * Untagged messages go to the owner. Each hand-on is kept, and the newest is said under the pick.
 * Main without the setting (an older main, a test host) shows nothing.
 */
export function RoomOwner({ bridge, threadId, members, nameOf, onOwner }: RoomOwnerProps) {
  const t = useT();
  const selectId = useId();
  // Kept with the chat it belongs to, so another chat never shows this one's owner.
  const [loaded, setLoaded] = useState<RoomOwnerView | null>(null);
  const [busy, setBusy] = useState(false);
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
    setBusy(true);
    const result = await setRoomOwner(bridge, threadId, botId);
    setBusy(false);
    if (!result.ok) {
      setFailed(threadId);
      return;
    }
    setFailed(null);
    setLoaded(result.value);
    onOwner(result.value.ownerBotId);
  };

  const latest = view.log[0];
  return (
    <div className="chat-room-owner">
      <label htmlFor={selectId} className="muted small">
        {t('roomOwnerLabel')}
      </label>
      <select
        id={selectId}
        className="bot-input chat-pick-select"
        value={view.ownerBotId}
        disabled={busy}
        onChange={(e) => void change(e.target.value)}
      >
        {members.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </select>
      {latest && (
        <p className="muted small chat-room-owner-log">
          {latest.fromBotId === null
            ? fillTemplate(t('roomOwnerSet'), { to: nameOf(latest.toBotId) })
            : fillTemplate(t('roomOwnerMoved'), { from: nameOf(latest.fromBotId), to: nameOf(latest.toBotId) })}
        </p>
      )}
      {failed === threadId && (
        <p className="connections-error" role="alert">
          {t('roomOwnerFailed')}
        </p>
      )}
    </div>
  );
}
