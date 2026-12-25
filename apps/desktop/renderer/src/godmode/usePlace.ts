import { useEffect, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { checkMachine, listMachines, machineOfBot, machineOfThread, setMachineForThread, type MachineCheckView, type MachineView } from '../settings/machines';

/** This PC, or the id of another computer. */
export const HERE = 'pc';

export interface Places {
  machines: readonly MachineView[];
  /** What the chat itself is set to; null: its bot's place. */
  chat: string | null;
  /** Where its bot works; null: this PC. */
  bot: string | null;
}

type Read = { status: 'loading' } | { status: 'error' } | { status: 'ready'; places: Places };

async function readPlaces(bridge: MajarraBridge, threadId: string, botId: string | null): Promise<Read> {
  const [machines, chat, bot] = await Promise.all([listMachines(bridge), machineOfThread(bridge, threadId), botId === null ? { ok: true as const, value: null } : machineOfBot(bridge, botId)]);
  if (!machines.ok || !chat.ok || !bot.ok) return { status: 'error' };
  return { status: 'ready', places: { machines: machines.value, chat: chat.value, bot: bot.value } };
}

/** Why bots cannot work on that computer yet, as main would answer; null when they can. */
export const notYet = (machine: MachineView): boolean => machine.kind === 'ssh' && machine.os === 'windows';

/**
 * Where a chat's work happens, read from main and never guessed: until main has said it, nothing is
 * picked. Another computer than the chat's own is a move of the chat, made before God mode goes on.
 */
export function usePlace(bridge: MajarraBridge, threadId: string, botId: string | null) {
  const [read, setRead] = useState<Read>({ status: 'loading' });
  const [picked, setPicked] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [check, setCheck] = useState<{ id: string; result: MachineCheckView | 'checking' | null } | null>(null);

  useEffect(() => {
    let live = true;
    void readPlaces(bridge, threadId, botId).then((next) => {
      if (live) setRead(next);
    });
    return () => {
      live = false;
    };
  }, [bridge, threadId, botId, round]);

  const places = read.status === 'ready' ? read.places : null;
  const home = places && (places.chat ?? places.bot ?? HERE);
  const place = picked ?? home;

  // A computer is asked whether it answers as soon as it is the one to work on.
  const other = place === null || place === HERE ? null : place;
  useEffect(() => {
    if (other === null) return undefined;
    let live = true;
    void (async () => {
      setCheck({ id: other, result: 'checking' });
      const r = await checkMachine(bridge, other);
      if (live) setCheck({ id: other, result: r.ok ? r.value : null });
    })();
    return () => {
      live = false;
    };
  }, [bridge, other]);

  return {
    status: read.status,
    places,
    /** null while it is not known. */
    place,
    botPlace: places && (places.bot ?? HERE),
    check: check !== null && check.id === other ? check.result : null,
    pick: setPicked,
    retry: () => {
      setRead({ status: 'loading' });
      setRound((n) => n + 1);
    },
    /** Moves the chat to the picked place. Gives the way back, or null when it could not move. */
    move: async (): Promise<(() => Promise<void>) | null> => {
      if (!places || place === home) return async () => undefined;
      const r = await setMachineForThread(bridge, threadId, other);
      return r.ok ? async () => void (await setMachineForThread(bridge, threadId, places.chat)) : null;
    },
  };
}
