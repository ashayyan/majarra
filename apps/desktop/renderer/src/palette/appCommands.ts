import type { BotSummary, RoomSummary, RoutineSummary, ThreadSummary } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { translate, type MessageKey } from '../i18n';
import { THREAD_KEYS, threadShortcut } from '../keymap/keymap';
import { shortcutsNow } from '../keymap/overrides';
import type { SettingsGroup } from '../settings/SettingsScreen';
import type { PaletteCommand } from './CommandPalette';
import { SETTINGS_PARTS } from './settingsParts';

export interface AppCommandInput {
  /** Rail threads in rail order. Empty without the app bridge. */
  threads: readonly ThreadSummary[];
  /** The chat view is there: new chat and the composer work. */
  canChat: boolean;
  newChat: () => void;
  focusComposer: () => void;
  openThread: (thread: ThreadSummary) => void;
  stopAll: () => void;
  /** Stops the open chat's own run. Left out while nothing works there. */
  stopRun?: () => void;
  /** P2-F1: show the galaxy home. Left out without the app bridge (no bots to draw). */
  openGalaxy?: () => void;
  /** P2-F3: open the memory panel. Without it (no app bridge) the palette has no memory row. */
  openMemory?: () => void;
  /** Opens the usage screen (P1-F3); left out without the app bridge, which the screen reads. */
  openUsage?: () => void;
  /** P4-F1: open the logbook (audit log). Left out without the app bridge, which it reads. */
  openLogbook?: () => void;
  /** P6-F1: open connected apps. Left out without the app bridge, which it reads. */
  openConnections?: () => void;
  /** P12-F3: open settings, on one of its groups where one is named. Left out without the app bridge, which it reads. */
  openSettings?: (group?: SettingsGroup) => void;
  /** Opens God mode's form; the phrase in it still turns it on. */
  openGodMode?: () => void;
  /** P12-H4: start a pipeline of bots. Left out without the app bridge and its bots. */
  openPipeline?: () => void;
  /** Model teams: roles with their own engine, model, effort and cap. Left out without the app bridge and its bots. */
  openTeam?: () => void;
  /** P12-O3b: review the documents the bots delivered. Left out without the app bridge. */
  openDocuments?: () => void;
  /** The boards, and a new one. Left out without the app bridge, and until Boards is ready. */
  boards?: { open: () => void; newBoard: () => void };
  /** What the bots made, documents to review included. Left out without the app bridge, and until the Library is ready. */
  openLibrary?: () => void;
  /** P7-F1: open the open chat's git copy panel. Only for a saved chat outside a room. */
  openCode?: () => void;
  /** P12-J3/J4: read and forget the meetings the bots recorded. Left out without the app bridge. */
  openMeetings?: () => void;
  /** Trophies and the season pass (2026-12-17). Left out without the app bridge. */
  openTrophies?: () => void;
  /** The skills pop-up (learned and installed skills) over the chat. Left out without the app bridge. */
  openSkills?: () => void;
  /** P7-F3: show the keyboard shortcuts sheet (Ctrl+/). */
  openShortcuts?: () => void;
  /** P5-F2: open the first-run welcome again, at step 1. Left out without the app bridge. */
  showWelcome?: () => void;
  /**
   * P2-F2: live bots and the editor. Without them (no app bridge) the palette has no bot rows.
   * At the limit (MAX_BOTS) New bot still opens the editor, which says why it cannot create.
   */
  bots?: {
    list: readonly BotSummary[];
    newBot: () => void;
    edit: (bot: BotSummary) => void;
    chat: (bot: BotSummary) => void;
  };
  /** P2-F2: live rooms and the room editor. Without them (no app bridge) the palette has no room rows. */
  rooms?: {
    list: readonly RoomSummary[];
    newRoom: () => void;
    edit: (room: RoomSummary) => void;
    chat: (room: RoomSummary) => void;
  };
  /** P5-F4: routines and their editor. Without them (no app bridge) the palette has no routine rows. */
  routines?: {
    list: readonly RoutineSummary[];
    /** Shows the next runs. */
    open: () => void;
    newRoutine: () => void;
    edit: (routine: RoutineSummary) => void;
  };
}

/** A row found by its label, and by the words under `alt` where it has some. */
const named = (label: MessageKey, alt?: MessageKey) => ({ label: translate(label), alt: alt === undefined ? [] : [translate(alt)] });

/** What the palette offers (UX-5). */
export function appCommands(input: AppCommandInput): PaletteCommand[] {
  const commands: PaletteCommand[] = [];
  const keys = shortcutsNow();

  if (input.canChat) {
    commands.push(
      {
        id: 'new-chat',
        group: 'create',
        icon: 'new',
        ...named('chatNew'),
        shortcut: keys.newChat,
        run: input.newChat,
      },
      {
        id: 'composer',
        group: 'go',
        icon: 'composer',
        ...named('cmdFocusComposer'),
        shortcut: keys.focusComposer,
        run: input.focusComposer,
      },
    );
  }

  if (input.openGalaxy) {
    commands.push({
      id: 'galaxy',
      group: 'go',
      icon: 'sky',
      ...named('cmdGalaxy', 'cmdGalaxyAlt'),
      run: input.openGalaxy,
    });
  }

  if (input.openMemory) {
    commands.push({
      id: 'memory',
      group: 'go',
      icon: 'memory',
      ...named('cmdMemory', 'cmdMemoryAlt'),
      run: input.openMemory,
    });
  }
  if (input.routines) {
    commands.push({ id: 'routines', group: 'go', icon: 'routine', ...named('cmdRoutines', 'cmdRoutinesAlt'), run: input.routines.open });
  }
  if (input.openUsage) {
    commands.push({ id: 'usage', group: 'go', icon: 'usage', ...named('cmdUsage', 'cmdUsageAlt'), run: input.openUsage });
  }
  if (input.openLogbook) {
    commands.push({
      id: 'logbook',
      group: 'go',
      icon: 'logbook',
      ...named('cmdLogbook', 'cmdLogbookAlt'),
      run: input.openLogbook,
    });
  }
  if (input.openConnections) {
    commands.push({
      id: 'connections',
      group: 'go',
      icon: 'connections',
      ...named('cmdConnections', 'cmdConnectionsAlt'),
      run: input.openConnections,
    });
  }
  if (input.openSettings) {
    commands.push({
      id: 'settings',
      group: 'go',
      icon: 'settings',
      ...named('cmdSettings', 'cmdSettingsAlt'),
      run: () => input.openSettings?.(),
    });
    for (const [group, parts] of Object.entries(SETTINGS_PARTS) as [SettingsGroup, (typeof SETTINGS_PARTS)[SettingsGroup]][]) {
      for (const { title, alt } of parts) {
        commands.push({ id: `settings-${title}`, group: 'settings', icon: 'settings', ...named(title, alt), whenAsked: true, run: () => input.openSettings?.(group) });
      }
    }
  }
  if (input.openPipeline) {
    commands.push({
      id: 'new-pipeline',
      group: 'create',
      icon: 'pipeline',
      ...named('cmdPipeline', 'cmdPipelineAlt'),
      run: input.openPipeline,
    });
  }
  if (input.openTeam) {
    commands.push({
      id: 'model-team',
      group: 'go',
      icon: 'sky',
      ...named('teamTitle', 'cmdTeamAlt'),
      run: input.openTeam,
    });
  }
  if (input.openDocuments) {
    commands.push({
      id: 'review-documents',
      group: 'go',
      icon: 'document',
      ...named('cmdDocuments', 'cmdDocumentsAlt'),
      run: input.openDocuments,
    });
  }
  if (input.boards) {
    commands.push(
      { id: 'boards', group: 'go', icon: 'board', ...named('boardTitle', 'boardTitleAlt'), run: input.boards.open },
      { id: 'new-board', group: 'create', icon: 'new', ...named('boardNew', 'boardNewAlt'), run: input.boards.newBoard },
    );
  }
  if (input.openLibrary) {
    commands.push({ id: 'library', group: 'go', icon: 'library', ...named('libraryTitle', 'libraryTitleAlt'), run: input.openLibrary });
  }
  if (input.openCode) {
    commands.push({
      id: 'git-copy',
      group: 'create',
      icon: 'branch',
      ...named('cmdCode', 'cmdCodeAlt'),
      run: input.openCode,
    });
  }
  if (input.openSkills) {
    commands.push({
      id: 'skills',
      group: 'go',
      icon: 'skill',
      ...named('cmdSkills', 'cmdSkillsAlt'),
      run: input.openSkills,
    });
  }
  if (input.openMeetings) {
    commands.push({
      id: 'meetings',
      group: 'go',
      icon: 'meeting',
      ...named('cmdMeetings', 'cmdMeetingsAlt'),
      run: input.openMeetings,
    });
  }
  if (input.openTrophies) {
    commands.push({
      id: 'trophies',
      group: 'go',
      icon: 'trophy',
      ...named('cmdTrophies', 'cmdTrophiesAlt'),
      run: input.openTrophies,
    });
  }

  if (input.bots) {
    commands.push({
      id: 'new-bot',
      group: 'create',
      icon: 'new',
      ...named('cmdNewBot', 'cmdNewBotAlt'),
      run: input.bots.newBot,
    });
  }

  if (input.rooms) {
    commands.push({
      id: 'new-room',
      group: 'create',
      icon: 'new',
      ...named('cmdNewRoom', 'cmdNewRoomAlt'),
      run: input.rooms.newRoom,
    });
  }

  if (input.routines) {
    commands.push({
      id: 'new-routine',
      group: 'create',
      icon: 'new',
      ...named('cmdNewRoutine', 'cmdNewRoutineAlt'),
      run: input.routines.newRoutine,
    });
  }

  if (input.openShortcuts) {
    commands.push({
      id: 'shortcuts',
      group: 'actions',
      icon: 'keys',
      ...named('cmdShortcuts', 'cmdShortcutsAlt'),
      shortcut: keys.shortcuts,
      run: input.openShortcuts,
    });
  }

  if (input.showWelcome) {
    commands.push({
      id: 'welcome',
      group: 'actions',
      icon: 'welcome',
      ...named('cmdOnboarding', 'cmdOnboardingAlt'),
      run: input.showWelcome,
    });
  }

  if (input.openGodMode) {
    commands.push({
      id: 'god-mode',
      group: 'actions',
      icon: 'god',
      ...named('godOpen', 'cmdGodAlt'),
      run: input.openGodMode,
    });
  }
  if (input.stopRun) {
    commands.push({ id: 'stop-run', group: 'actions', icon: 'stop', ...named('runPanelStop'), run: input.stopRun });
  }
  commands.push({
    id: 'stop-all',
    group: 'actions',
    icon: 'stop',
    tone: 'ember',
    ...named('stopAll'),
    shortcut: keys.stopAll,
    run: input.stopAll,
  });

  // Each bot: start a new chat with it, or edit it.
  const bots = input.bots;
  for (const bot of bots?.list ?? []) {
    const row = (key: MessageKey) => ({
      label: fillTemplate(translate(key), { name: bot.name }),
      alt: [],
      bot: { name: bot.name, template: translate(key), ...(key === 'botChatWith' && { planet: bot.avatar }) },
    });
    commands.push(
      { id: `bot-chat-${bot.id}`, group: 'bots', icon: 'bot', ...row('botChatWith'), run: () => bots?.chat(bot) },
      { id: `bot-edit-${bot.id}`, group: 'bots', icon: 'edit', ...row('cmdEditBot'), run: () => bots?.edit(bot) },
    );
  }

  // Each room: start a new chat in it, or edit it (a room with no members left has nobody to answer).
  const rooms = input.rooms;
  for (const room of rooms?.list ?? []) {
    const row = (key: MessageKey) => ({
      label: fillTemplate(translate(key), { name: room.name }),
      alt: [],
      bot: { name: room.name, template: translate(key) },
    });
    if (room.memberIds.length > 0) {
      commands.push({ id: `room-chat-${room.id}`, group: 'rooms', icon: 'room', ...row('roomChatIn'), run: () => rooms?.chat(room) });
    }
    commands.push({ id: `room-edit-${room.id}`, group: 'rooms', icon: 'edit', ...row('cmdEditRoom'), run: () => rooms?.edit(room) });
  }

  // Each routine opens its editor, found by its name.
  const routines = input.routines;
  for (const routine of routines?.list ?? []) {
    commands.push({
      id: `routine-edit-${routine.id}`,
      group: 'routines',
      icon: 'routine',
      label: fillTemplate(translate('cmdEditRoutine'), { name: routine.name }),
      alt: [],
      bot: { name: routine.name, template: translate('cmdEditRoutine') },
      run: () => routines?.edit(routine),
    });
  }

  input.threads.slice(0, THREAD_KEYS).forEach((thread, i) => {
    commands.push({
      id: `thread-${thread.id}`,
      group: 'threads',
      icon: 'thread',
      label: thread.title,
      alt: [],
      shortcut: threadShortcut(i),
      run: () => input.openThread(thread),
    });
  });
  return commands;
}
