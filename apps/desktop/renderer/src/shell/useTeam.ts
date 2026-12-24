import { useEffect, useMemo, useRef, useState } from 'react';
import type { BotSummary, MajarraBridge, RoomSummary, RoutineSummary } from '../bridge';
import type { BotEditorDone } from '../bots/BotEditor';
import { useBots } from '../bots/useBots';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import type { RoomEditorDone } from '../rooms/RoomEditor';
import { useRooms } from '../rooms/useRooms';
import type { RoutineEditorDone, RoutineStart } from '../routines/RoutineEditor';
import { useRoutines } from '../routines/useRoutines';
import type { Navigation } from './useNavigation';

/** After a delete, the row that had the focus is gone: give it to what adds a new one. */
function useRefocus(selector: string, list: unknown) {
  const due = useRef(false);
  useEffect(() => {
    if (!due.current) return;
    due.current = false;
    if (document.activeElement === document.body) document.querySelector<HTMLElement>(selector)?.focus();
  }, [selector, list]);
  return () => {
    due.current = true;
  };
}

/**
 * The bots, rooms and routines main has (null until it answers, or without the app bridge), whose
 * editor is open, and what each editor's end means for the lists and for the open chat.
 */
export function useTeam(bridge: MajarraBridge | null, nav: Navigation, refreshList: () => void) {
  const t = useT();
  const botsState = useBots(bridge);
  const { rooms: roomList, reload: reloadRooms } = useRooms(bridge);
  const { routines: routineList, failed: routinesFailed, reload: reloadRoutines } = useRoutines(bridge);
  const bots = bridge ? botsState.bots : null;
  const rooms = bridge ? roomList : null;
  const routinesShown = bridge !== null && bots !== null && rooms !== null;
  const routines = useMemo(() => (routinesShown ? (routineList ?? []) : null), [routinesShown, routineList]);

  // Null in an editor's slot: it makes a new one.
  const [botEditor, setBotEditor] = useState<{ bot: BotSummary | null } | null>(null);
  const [roomEditor, setRoomEditor] = useState<{ room: RoomSummary | null } | null>(null);
  const [routineEditor, setRoutineEditor] = useState<{ routine: RoutineSummary | null; start?: RoutineStart } | null>(null);
  const [status, setStatus] = useState({ bot: '', room: '', routine: '' });
  const say = (what: keyof typeof status, words: string) => setStatus((s) => ({ ...s, [what]: words }));

  const refocusBot = useRefocus('[data-bot-add]', bots);
  const refocusRoom = useRefocus('[data-room-add]', rooms);
  const refocusRoutine = useRefocus('[data-routine-add]', routineList);

  const botDone = (done: BotEditorDone) => {
    botsState.reload();
    // A bot's name, planet or delete changes the rooms it sits in.
    reloadRooms();
    switch (done.kind) {
      case 'created':
        return say('bot', fillTemplate(t('botCreated'), { name: done.bot.name }));
      case 'saved':
        nav.botRenamed(done.bot);
        return say('bot', fillTemplate(t('botSaved'), { name: done.bot.name }));
      case 'deleted':
        nav.botGone(done.bot.id);
        refreshList();
        refocusBot();
        return say('bot', fillTemplate(t(done.archived ? 'botDeleted' : 'botRemoved'), { name: done.bot.name }));
      case 'imported':
        return say('bot', fillTemplate(t('botPackImported'), { title: done.title }));
      case 'gone':
        return say('bot', t('botGone'));
    }
  };

  const roomDone = (done: RoomEditorDone) => {
    reloadRooms();
    switch (done.kind) {
      case 'created':
        return say('room', fillTemplate(t('roomCreated'), { name: done.room.name }));
      case 'saved':
        return say('room', fillTemplate(t('roomSaved'), { name: done.room.name }));
      case 'deleted':
        nav.roomGone(done.room.id);
        refreshList();
        refocusRoom();
        return say('room', fillTemplate(t(done.archived ? 'roomDeleted' : 'roomRemoved'), { name: done.room.name }));
      case 'gone':
        return say('room', t('roomGone'));
    }
  };

  const routineDone = (done: RoutineEditorDone) => {
    reloadRoutines();
    switch (done.kind) {
      case 'created':
        return say('routine', fillTemplate(t('routineCreated'), { name: done.routine.name }));
      case 'saved':
        return say('routine', fillTemplate(t('routineSaved'), { name: done.routine.name }));
      case 'deleted':
        refocusRoutine();
        return say('routine', fillTemplate(t('routineDeleted'), { name: done.routine.name }));
      case 'gone':
        return say('routine', t('routineGone'));
    }
  };

  return {
    bots,
    botsFailed: botsState.failed,
    rooms,
    routines,
    /** They could not be read, so the empty list says nothing. */
    routinesFailed: routinesFailed && routineList === null,
    status,
    reloadRoutines,
    botEditor,
    editBot: (bot: BotSummary | null) => {
      say('bot', '');
      setBotEditor({ bot });
    },
    closeBotEditor: () => setBotEditor(null),
    botDone,
    chatWithBot: (bot: BotSummary) => nav.open({ threadId: null, bot: { id: bot.id, name: bot.name }, focusComposer: true }),
    roomEditor,
    editRoom: (room: RoomSummary | null) => {
      say('room', '');
      setRoomEditor({ room });
    },
    closeRoomEditor: () => setRoomEditor(null),
    roomDone,
    chatInRoom: (room: RoomSummary) => nav.open({ threadId: null, roomId: room.id, focusComposer: true }),
    routineEditor,
    editRoutine: (routine: RoutineSummary | null, start?: RoutineStart) => {
      say('routine', '');
      setRoutineEditor({ routine, ...(start && { start }) });
    },
    closeRoutineEditor: () => setRoutineEditor(null),
    routineDone,
  };
}

export type Team = ReturnType<typeof useTeam>;

/** Runs `act` with the one of `list` that has this id, if it is still there. */
export function withId<T extends { id: string }>(list: readonly T[] | null, act: (item: T) => void) {
  return (id: string) => {
    const item = list?.find((x) => x.id === id);
    if (item) act(item);
  };
}
