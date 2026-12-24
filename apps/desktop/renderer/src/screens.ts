import { lazyScreen } from './lazyScreen';

// Speed pass (2026-12-17): screens, editors and panels that are not on screen at start live in
// their own chunks, so the ask bar's window never loads them. They are defined here, apart from
// App, so the main window's entry can fetch them in parallel with the App chunk and have them all
// in before its first render (main.tsx, loadStartScreens): each then opens at once, as before.
export const MemoryPanel = lazyScreen(() => import('./memory/MemoryPanel').then((m) => m.MemoryPanel));
export const UsageScreen = lazyScreen(() => import('./usage/UsageScreen').then((m) => m.UsageScreen));
export const LogbookScreen = lazyScreen(() => import('./logbook/LogbookScreen').then((m) => m.LogbookScreen));
export const ConnectionsScreen = lazyScreen(() => import('./connections/ConnectionsScreen').then((m) => m.ConnectionsScreen));
export const SettingsScreen = lazyScreen(() => import('./settings/SettingsScreen').then((m) => m.SettingsScreen));
export const PipelineScreen = lazyScreen(() => import('./pipeline/PipelineScreen').then((m) => m.PipelineScreen));
export const TeamScreen = lazyScreen(() => import('./teams/TeamScreen').then((m) => m.TeamScreen));
export const BoardsScreen = lazyScreen(() => import('./boards/BoardsScreen').then((m) => m.BoardsScreen));
export const LibraryScreen = lazyScreen(() => import('./library/LibraryScreen').then((m) => m.LibraryScreen));
export const TrophiesScreen = lazyScreen(() => import('./trophies/TrophiesScreen').then((m) => m.TrophiesScreen));
export const MeetingsScreen = lazyScreen(() => import('./meetings/MeetingsScreen').then((m) => m.MeetingsScreen));
export const BotEditor = lazyScreen(() => import('./bots/BotEditor').then((m) => m.BotEditor));
export const RoomEditor = lazyScreen(() => import('./rooms/RoomEditor').then((m) => m.RoomEditor));
export const RoutineEditor = lazyScreen(() => import('./routines/RoutineEditor').then((m) => m.RoutineEditor));
export const Onboarding = lazyScreen(() => import('./onboarding/Onboarding').then((m) => m.Onboarding));

// The terminal (xterm, the largest library in the app) stays out of the start; it is fetched once
// the window is idle, or when first opened if that comes sooner.
export const TerminalPanel = lazyScreen(() => import('./code/TerminalPanel').then((m) => m.TerminalPanel), { whenIdle: true });
