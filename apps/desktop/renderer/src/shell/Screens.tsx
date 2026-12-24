import type { MajarraBridge, ThreadSummary } from '../bridge';
import type { BotView, TodayUsage } from '../galaxy/model';
import { RoutinesScreen } from '../routines/RoutinesScreen';
import {
  ConnectionsScreen,
  DocumentsScreen,
  LogbookScreen,
  MeetingsScreen,
  PipelineScreen,
  SettingsScreen,
  TeamScreen,
  TrophiesScreen,
  UsageScreen,
} from '../screens';
import type { SettingsGroup } from '../settings/SettingsScreen';
import type { Trophies } from '../trophies/useTrophies';
import type { ScreenView } from './useNavigation';
import type { Team } from './useTeam';

interface ScreensProps {
  view: ScreenView;
  bridge: MajarraBridge;
  onClose: () => void;
  today: TodayUsage;
  threads: readonly ThreadSummary[];
  team: Team;
  bots: readonly BotView[];
  trophies: Trophies;
  onShowBrief: () => void;
  onOpenSkills: () => void;
  /** The group Settings opens on, when it was opened for one thing. */
  settingsGroup?: SettingsGroup | undefined;
  /** P12-H4: a pipeline or a team started; its first step's chat opens. */
  onStarted: (threadIds: readonly string[]) => void;
}

/** The screen that covers the chat. */
export function Screens({ view, bridge, onClose, today, threads, team, bots, trophies, onShowBrief, onOpenSkills, settingsGroup, onStarted }: ScreensProps) {
  const close = { bridge, onClose };
  switch (view) {
    case 'usage':
      return <UsageScreen {...close} today={today} />;
    case 'logbook':
      return <LogbookScreen {...close} bots={team.bots} rooms={team.rooms} threads={threads} />;
    case 'connections':
      return <ConnectionsScreen {...close} />;
    case 'routines':
      return (
        <RoutinesScreen
          routines={team.routines ?? []}
          bots={team.bots ?? []}
          rooms={team.rooms ?? []}
          onEdit={(routine) => team.editRoutine(routine)}
          open={team.routineEditor ? (team.routineEditor.routine?.id ?? 'new') : null}
          status={team.status.routine}
          onClose={onClose}
        />
      );
    case 'settings':
      return <SettingsScreen {...close} onShowBrief={onShowBrief} onOpenSkills={onOpenSkills} startOn={settingsGroup} />;
    case 'pipeline':
      return <PipelineScreen {...close} bots={team.bots ?? []} onStarted={onStarted} />;
    case 'team':
      return <TeamScreen {...close} bots={team.bots ?? []} onStarted={onStarted} />;
    case 'documents':
      return <DocumentsScreen {...close} />;
    case 'meetings':
      return <MeetingsScreen {...close} />;
    case 'trophies':
      return <TrophiesScreen trophies={trophies} bots={bots} onClose={onClose} />;
  }
}
