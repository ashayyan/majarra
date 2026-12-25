import type { BoardTarget } from '../boards/BoardsScreen';
import type { MajarraBridge, ThreadSummary } from '../bridge';
import type { FileViewRequest } from '../fileview/api';
import type { BotView, TodayUsage } from '../galaxy/model';
import { RoutinesScreen } from '../routines/RoutinesScreen';
import {
  BoardsScreen,
  ConnectionsScreen,
  LibraryScreen,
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

/** The group Settings opens on, when it was opened for one thing. Each request has its own number, so asking again opens it again. */
export interface SettingsRequest {
  n: number;
  group?: SettingsGroup;
}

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
  settings: SettingsRequest;
  /** P12-H4: a pipeline or a team started; its first step's chat opens. */
  onStarted: (threadIds: readonly string[]) => void;
  /** What Boards opens on, when it was opened for one thing. */
  boardTarget?: BoardTarget | undefined;
  /** The file the Library opens on, when it was opened for one. */
  libraryFile?: FileViewRequest | undefined;
  onOpenThread: (threadId: string) => void;
  onOpenBoard: (target: BoardTarget) => void;
  onDraft: (text: string) => void;
}

/** The screen that covers the chat. */
export function Screens({ view, bridge, onClose, today, threads, team, bots, trophies, onShowBrief, onOpenSkills, settings, onStarted, boardTarget, libraryFile, onOpenThread, onOpenBoard, onDraft }: ScreensProps) {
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
      return <SettingsScreen key={settings.n} {...close} onShowBrief={onShowBrief} onOpenSkills={onOpenSkills} startOn={settings.group} />;
    case 'pipeline':
      return <PipelineScreen {...close} bots={team.bots ?? []} onStarted={onStarted} />;
    case 'team':
      return <TeamScreen {...close} bots={team.bots ?? []} onStarted={onStarted} />;
    case 'boards':
      return (
        <BoardsScreen
          {...close}
          open={boardTarget}
          bots={team.bots ?? []}
          onOpenThread={onOpenThread}
          onNewRoutine={(start) => team.editRoutine(null, start)}
          onDraft={onDraft}
        />
      );
    case 'library':
      return <LibraryScreen {...close} file={libraryFile} bots={team.bots ?? []} onOpenThread={onOpenThread} onOpenBoard={onOpenBoard} />;
    case 'meetings':
      return <MeetingsScreen {...close} />;
    case 'trophies':
      return <TrophiesScreen trophies={trophies} bots={bots} onClose={onClose} />;
  }
}
