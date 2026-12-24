import type { MajarraBridge } from '../bridge';
import { BotEditor, RoomEditor, RoutineEditor } from '../screens';
import { setRecordedDraft } from '../skills/recorded-draft';
import type { Team } from './useTeam';

interface TeamEditorsProps {
  bridge: MajarraBridge;
  team: Team;
  onOpenSkills: () => void;
  /** A routine was run from its editor: its chat is in the list now. */
  onRan: () => void;
}

/** The editor of a bot, a room or a routine, over the app while it is open. */
export function TeamEditors({ bridge, team, onOpenSkills, onRan }: TeamEditorsProps) {
  const { bots, rooms, botEditor, roomEditor, routineEditor } = team;
  if (!bots) return null;
  return (
    <>
      {botEditor && (
        <BotEditor
          bridge={bridge}
          bot={botEditor.bot}
          bots={bots}
          onDone={team.botDone}
          onClose={team.closeBotEditor}
          onNewChat={team.chatWithBot}
          onOpenSkills={onOpenSkills}
        />
      )}
      {roomEditor && (
        <RoomEditor bridge={bridge} room={roomEditor.room} bots={bots} onDone={team.roomDone} onClose={team.closeRoomEditor} onNewChat={team.chatInRoom} />
      )}
      {rooms && routineEditor && (
        <RoutineEditor
          bridge={bridge}
          routine={routineEditor.routine}
          {...(routineEditor.start ? { start: routineEditor.start } : {})}
          bots={bots}
          rooms={rooms}
          onDone={(done) => {
            // P12-S7: a recording saved as a routine is done with; its draft goes.
            if (routineEditor.start && done.kind === 'created') setRecordedDraft(null);
            team.routineDone(done);
          }}
          onClose={team.closeRoutineEditor}
          onRan={onRan}
        />
      )}
    </>
  );
}
