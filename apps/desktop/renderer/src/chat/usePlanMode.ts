import { useCallback, useEffect, useRef, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { getPlan, onChatChange, setPlanMode, type PlanRefusal } from './essentialsApi';

/** The plan a bot wrote while plan mode is on, for the person to change, approve or drop. */
export interface PlanDraft {
  id: string;
  text: string;
  status: 'draft' | 'approved' | 'dismissed';
  createdAt: string;
}

export interface PlanMode {
  /** The bot plans and changes nothing. */
  on: boolean;
  /** The chat's newest plan, unless the person dropped it. */
  plan: PlanDraft | null;
  setOn: (on: boolean) => void;
  /** Why the last press changed nothing. */
  refused: PlanRefusal | 'FAILED' | null;
  /** The person goes on without it: the reason is said no more. */
  goOn: () => void;
  /** Before a new chat's first message: sets on main what was picked here. False: the chat is not held to a plan, and nothing may go. */
  settle: (threadId: string) => Promise<boolean>;
  /** Reads both again. */
  reload: () => void;
}

interface Known {
  threadId: string;
  on: boolean;
  plan: PlanDraft | null;
}

/** Plan mode of one chat, as main has it. In a new chat it is only picked, and set once the chat is there. */
export function usePlanMode(bridge: MajarraBridge | null, threadId: string | null): PlanMode {
  const [known, setKnown] = useState<Known | null>(null);
  const [picked, setPicked] = useState(false);
  const [refused, setRefused] = useState<PlanMode['refused']>(null);
  /** The newest question to main: an older answer that comes late says nothing. */
  const asks = useRef(0);

  const reload = useCallback(() => {
    if (!bridge || threadId === null) return;
    const mine = ++asks.current;
    void getPlan(bridge, threadId).then((r) => {
      if (r.ok && mine === asks.current) setKnown({ threadId, ...r.data });
    });
  }, [bridge, threadId]);
  useEffect(() => {
    if (!bridge || threadId === null) return undefined;
    reload();
    return onChatChange(bridge, (change) => {
      if (change.threadId === threadId && change.what === 'plan') reload();
    });
  }, [bridge, threadId, reload]);

  const set = async (id: string, on: boolean): Promise<boolean> => {
    if (!bridge) return false;
    setRefused(null);
    const r = await setPlanMode(bridge, id, on);
    if (!r.ok) {
      setRefused('FAILED');
      return false;
    }
    setRefused(r.data.refused);
    setKnown((now) => ({ threadId: id, on: r.data.on, plan: now?.threadId === id ? now.plan : null }));
    return r.data.on === on;
  };

  const here = known?.threadId === threadId ? known : null;
  return {
    on: threadId === null ? picked : (here?.on ?? false),
    plan: here?.plan && here.plan.status !== 'dismissed' ? here.plan : null,
    refused,
    goOn: () => setRefused(null),
    reload,
    setOn: (on) => {
      setRefused(null);
      if (threadId === null) setPicked(on);
      else void set(threadId, on);
    },
    settle: async (id) => {
      if (!picked) return true;
      const held = await set(id, true);
      setPicked(false);
      return held;
    },
  };
}
