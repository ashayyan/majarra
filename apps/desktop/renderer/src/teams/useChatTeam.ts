import { useEffect, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { getChatTeam, onTeamSwitched, setChatTeam } from './api';
import { onTeamLive } from './useTeamLive';

export interface PickedTeam {
  id: string;
  name: string;
}

/** The team a chat works with, as its composer knows it. */
export interface ChatTeam {
  /** The team that is on; null for none. While it is on, it decides which model does what. */
  on: PickedTeam | null;
  /** Turns a team on, or off with null. False: main refused, and `refused` says why. */
  use: (team: PickedTeam | null) => Promise<boolean>;
  /** Main's code for the last switch it refused; gone once the picker closes. */
  refused: string | null;
  /** The picker is open. */
  picking: boolean;
  setPicking: (open: boolean) => void;
  /** Hands a new chat the team picked before its first message. */
  settle: (threadId: string) => Promise<void>;
}

export function useChatTeam(bridge: MajarraBridge | null, threadId: string | null): ChatTeam {
  const [picking, setOpen] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  /** A new chat has no id yet: what is picked for it waits under null. */
  const [found, setFound] = useState<{ threadId: string | null; team: PickedTeam | null }>({ threadId: null, team: null });
  const on = found.threadId === threadId ? found.team : null;

  useEffect(() => {
    if (!bridge || threadId === null) return undefined;
    let live = true;
    const read = () =>
      void getChatTeam(bridge, threadId).then((team) => {
        if (live) setFound({ threadId, team });
      });
    read();
    const stops = [onTeamSwitched((id) => id === threadId && read()), onTeamLive(bridge, (team) => team.threadId === threadId && read())];
    window.addEventListener('focus', read);
    return () => {
      live = false;
      window.removeEventListener('focus', read);
      for (const stop of stops) stop();
    };
  }, [bridge, threadId]);

  const setPicking = (open: boolean) => {
    setOpen(open);
    if (!open) setRefused(null);
  };
  const put = async (to: string, team: PickedTeam | null): Promise<boolean> => {
    if (!bridge) return false;
    const set = await setChatTeam(bridge, to, team?.id ?? null);
    if (set.ok) setFound({ threadId: to, team });
    else setRefused(set.code);
    return set.ok;
  };
  return {
    on,
    refused,
    picking,
    setPicking,
    use: async (team) => {
      setRefused(null);
      if (threadId !== null) return put(threadId, team);
      setFound({ threadId, team });
      return true;
    },
    settle: async (to) => {
      // The message goes out either way; a team that did not come with it is said, not hidden.
      if (on !== null && !(await put(to, on))) setOpen(true);
    },
  };
}
