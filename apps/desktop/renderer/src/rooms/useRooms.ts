import { useEffect, useState } from 'react';
import { listRooms, type MajarraBridge, type RoomSummary } from '../bridge';

export interface RoomsState {
  /** Live rooms from room.list, oldest first; null without a bridge, before the first answer or after a failure. */
  rooms: readonly RoomSummary[] | null;
  failed: boolean;
  /** Read room.list again (after a room or a bot changed). */
  reload: () => void;
}

/** The app's rooms (P2-F2): read from main through room.list, re-read on reload(). */
export function useRooms(bridge: MajarraBridge | null): RoomsState {
  const [state, setState] = useState<{ rooms: readonly RoomSummary[] | null; failed: boolean }>({ rooms: null, failed: false });
  const [key, setKey] = useState(0);

  useEffect(() => {
    if (!bridge) return;
    let live = true;
    void listRooms(bridge).then((result) => {
      if (!live) return;
      // A failed re-read keeps the last good list on screen.
      setState((s) => (result.ok ? { rooms: result.rooms, failed: false } : { rooms: s.rooms, failed: true }));
    });
    return () => {
      live = false;
    };
  }, [bridge, key]);

  return { ...state, reload: () => setKey((n) => n + 1) };
}
