import type { BotSummary, RoomSummary, RoutineSummary, ThreadSummary } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { translate, type Locale, type MessageKey } from '../i18n';
import { SHORTCUTS, THREAD_KEYS, threadShortcut } from '../keymap/keymap';
import type { Theme } from '../theme';
import type { PaletteCommand } from './CommandPalette';

export interface AppCommandInput {
  locale: Locale;
  theme: Theme;
  /** Rail threads in rail order. Empty without the app bridge. */
  threads: readonly ThreadSummary[];
  /** The chat view is there: new chat and the composer work. */
  canChat: boolean;
  newChat: () => void;
  focusComposer: () => void;
  openThread: (thread: ThreadSummary) => void;
  toggleTheme: () => void;
  setLocale: (locale: Locale) => void;
  stopAll: () => void;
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
  /** P12-F3: open settings. Left out without the app bridge, which it reads. */
  openSettings?: () => void;
  /** P12-H4: start a pipeline of bots. Left out without the app bridge and its bots. */
  openPipeline?: () => void;
  /** Model teams: roles with their own engine, model, effort and cap. Left out without the app bridge and its bots. */
  openTeam?: () => void;
  /** P12-O3b: review the documents the bots delivered. Left out without the app bridge. */
  openDocuments?: () => void;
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
    newRoutine: () => void;
    edit: (routine: RoutineSummary) => void;
  };
}

const OTHER: Readonly<Record<Locale, Locale>> = { ar: 'en', en: 'ar' };
const LANGUAGE_NAME: Readonly<Record<Locale, MessageKey>> = { ar: 'languageArabic', en: 'languageEnglish' };

/**
 * What the palette offers (UX-5). Settings has no screen yet, so it has no command. Each row is
 * findable in both languages: the label in the UI language, the other language as `alt`.
 */
export function appCommands(input: AppCommandInput): PaletteCommand[] {
  const { locale } = input;
  const other = OTHER[locale];
  const both = (key: MessageKey) => ({ label: translate(locale, key), alt: [translate(other, key)] });
  const commands: PaletteCommand[] = [];

  if (input.canChat) {
    commands.push(
      {
        id: 'new-chat',
        group: 'create',
        icon: 'new',
        ...both('chatNew'),
        shortcut: SHORTCUTS.newChat,
        run: input.newChat,
      },
      {
        id: 'composer',
        group: 'go',
        icon: 'composer',
        ...both('cmdFocusComposer'),
        shortcut: SHORTCUTS.focusComposer,
        run: input.focusComposer,
      },
    );
  }

  if (input.openGalaxy) {
    commands.push({
      id: 'galaxy',
      group: 'go',
      icon: 'planet',
      label: translate(locale, 'cmdGalaxy'),
      alt: [translate(other, 'cmdGalaxy'), translate(locale, 'cmdGalaxyAlt'), translate(other, 'cmdGalaxyAlt')],
      run: input.openGalaxy,
    });
  }

  if (input.openMemory) {
    commands.push({
      id: 'memory',
      group: 'go',
      icon: 'memory',
      label: translate(locale, 'cmdMemory'),
      alt: [translate(other, 'cmdMemory'), translate(locale, 'cmdMemoryAlt'), translate(other, 'cmdMemoryAlt')],
      run: input.openMemory,
    });
  }
  if (input.openUsage) {
    commands.push({ id: 'usage', group: 'go', icon: 'usage', ...both('cmdUsage'), run: input.openUsage });
  }
  if (input.openLogbook) {
    // Found as "Logbook" / «السجل», and by audit, history or activity in either language.
    commands.push({
      id: 'logbook',
      group: 'go',
      icon: 'logbook',
      label: translate(locale, 'cmdLogbook'),
      alt: [translate(other, 'cmdLogbook'), translate(locale, 'cmdLogbookAlt'), translate(other, 'cmdLogbookAlt')],
      run: input.openLogbook,
    });
  }
  if (input.openConnections) {
    // Found as "Connected apps" / «التطبيقات المتصلة», and by connectors, MCP or sign-in in either language.
    commands.push({
      id: 'connections',
      group: 'go',
      icon: 'connections',
      label: translate(locale, 'cmdConnections'),
      alt: [translate(other, 'cmdConnections'), translate(locale, 'cmdConnectionsAlt'), translate(other, 'cmdConnectionsAlt')],
      run: input.openConnections,
    });
  }
  if (input.openSettings) {
    // Found as "Settings" / «الإعدادات», and by notifications, preferences or options in either language.
    commands.push({
      id: 'settings',
      group: 'go',
      icon: 'theme',
      label: translate(locale, 'cmdSettings'),
      alt: [translate(other, 'cmdSettings'), translate(locale, 'cmdSettingsAlt'), translate(other, 'cmdSettingsAlt')],
      run: input.openSettings,
    });
  }
  if (input.openPipeline) {
    // Found as "New pipeline" / «سلسلة بوتات جديدة», and by chain, workflow or review in either language.
    commands.push({
      id: 'new-pipeline',
      group: 'create',
      icon: 'new',
      label: translate(locale, 'cmdPipeline'),
      alt: [translate(other, 'cmdPipeline'), translate(locale, 'cmdPipelineAlt'), translate(other, 'cmdPipelineAlt')],
      run: input.openPipeline,
    });
  }
  if (input.openTeam) {
    // Found as "Model team" / «فريق النماذج», and by orchestrator, planner, effort or cost in either language.
    commands.push({
      id: 'model-team',
      group: 'create',
      icon: 'new',
      label: translate(locale, 'cmdTeam'),
      alt: [translate(other, 'cmdTeam'), translate(locale, 'cmdTeamAlt'), translate(other, 'cmdTeamAlt')],
      run: input.openTeam,
    });
  }
  if (input.openDocuments) {
    // Found as "Review documents" / «مراجعة المستندات», and by Word, slides, PDF or edit in either language.
    commands.push({
      id: 'review-documents',
      group: 'go',
      icon: 'logbook',
      label: translate(locale, 'cmdDocuments'),
      alt: [translate(other, 'cmdDocuments'), translate(locale, 'cmdDocumentsAlt'), translate(other, 'cmdDocumentsAlt')],
      run: input.openDocuments,
    });
  }
  if (input.openCode) {
    // Found as "Work in a git copy" / «العمل في نسخة git», and by worktree, diff, branch or code.
    commands.push({
      id: 'git-copy',
      group: 'create',
      icon: 'composer',
      label: translate(locale, 'cmdCode'),
      alt: [translate(other, 'cmdCode'), translate(locale, 'cmdCodeAlt'), translate(other, 'cmdCodeAlt')],
      run: input.openCode,
    });
  }
  if (input.openSkills) {
    // Found as "Skills" / «المهارات», and by learned, install or SKILL.md in either language.
    commands.push({
      id: 'skills',
      group: 'go',
      icon: 'memory',
      label: translate(locale, 'cmdSkills'),
      alt: [translate(other, 'cmdSkills'), translate(locale, 'cmdSkillsAlt'), translate(other, 'cmdSkillsAlt')],
      run: input.openSkills,
    });
  }
  if (input.openMeetings) {
    // Found as "Meetings" / «الاجتماعات», and by notes, decisions or actions in either language.
    commands.push({
      id: 'meetings',
      group: 'go',
      icon: 'logbook',
      label: translate(locale, 'cmdMeetings'),
      alt: [translate(other, 'cmdMeetings'), translate(locale, 'cmdMeetingsAlt'), translate(other, 'cmdMeetingsAlt')],
      run: input.openMeetings,
    });
  }
  if (input.openTrophies) {
    // Found as "Trophies" / «الإنجازات», and by season, challenges or rewards in either language.
    commands.push({
      id: 'trophies',
      group: 'go',
      icon: 'constellation',
      label: translate(locale, 'cmdTrophies'),
      alt: [translate(other, 'cmdTrophies'), translate(locale, 'cmdTrophiesAlt'), translate(other, 'cmdTrophiesAlt')],
      run: input.openTrophies,
    });
  }

  if (input.bots) {
    commands.push({
      id: 'new-bot',
      group: 'create',
      icon: 'new',
      label: translate(locale, 'cmdNewBot'),
      alt: [translate(other, 'cmdNewBot'), translate(locale, 'cmdNewBotAlt'), translate(other, 'cmdNewBotAlt')],
      run: input.bots.newBot,
    });
  }

  if (input.rooms) {
    commands.push({
      id: 'new-room',
      group: 'create',
      icon: 'new',
      label: translate(locale, 'cmdNewRoom'),
      alt: [translate(other, 'cmdNewRoom'), translate(locale, 'cmdNewRoomAlt'), translate(other, 'cmdNewRoomAlt')],
      run: input.rooms.newRoom,
    });
  }

  if (input.routines) {
    commands.push({
      id: 'new-routine',
      group: 'create',
      icon: 'new',
      label: translate(locale, 'cmdNewRoutine'),
      alt: [translate(other, 'cmdNewRoutine'), translate(locale, 'cmdNewRoutineAlt'), translate(other, 'cmdNewRoutineAlt')],
      run: input.routines.newRoutine,
    });
  }

  const themeKey: MessageKey = input.theme === 'dark' ? 'cmdThemeLight' : 'cmdThemeDark';
  commands.push({ id: 'theme', group: 'actions', icon: 'theme', ...both(themeKey), run: input.toggleTheme });

  // The target language's name is written in that language in both UIs.
  const target = translate(other, LANGUAGE_NAME[other]);
  const languageLabel = (l: Locale) => fillTemplate(translate(l, 'cmdLanguage'), { language: target });
  commands.push({
    id: 'language',
    group: 'actions',
    icon: 'language',
    label: languageLabel(locale),
    alt: [languageLabel(other), translate(locale, LANGUAGE_NAME[other])],
    run: () => input.setLocale(other),
  });

  if (input.openShortcuts) {
    // Found as "Keyboard shortcuts" / «اختصارات لوحة المفاتيح», and by keys or hotkeys in either language.
    commands.push({
      id: 'shortcuts',
      group: 'actions',
      icon: 'composer',
      label: translate(locale, 'cmdShortcuts'),
      alt: [translate(other, 'cmdShortcuts'), translate(locale, 'cmdShortcutsAlt'), translate(other, 'cmdShortcutsAlt')],
      shortcut: SHORTCUTS.shortcuts,
      run: input.openShortcuts,
    });
  }

  if (input.showWelcome) {
    commands.push({
      id: 'welcome',
      group: 'actions',
      icon: 'welcome',
      label: translate(locale, 'cmdOnboarding'),
      alt: [translate(other, 'cmdOnboarding'), translate(locale, 'cmdOnboardingAlt'), translate(other, 'cmdOnboardingAlt')],
      run: input.showWelcome,
    });
  }

  commands.push({
    id: 'stop-all',
    group: 'actions',
    icon: 'stop',
    tone: 'ember',
    ...both('stopAll'),
    shortcut: SHORTCUTS.stopAll,
    run: input.stopAll,
  });

  // Each bot: edit it, or start a new chat with it. Found by its name in either language's words.
  const bots = input.bots;
  for (const bot of bots?.list ?? []) {
    const row = (key: MessageKey) => ({
      label: fillTemplate(translate(locale, key), { name: bot.name }),
      alt: [fillTemplate(translate(other, key), { name: bot.name })],
      bot: { name: bot.name, template: translate(locale, key), avatar: bot.avatar },
    });
    commands.push(
      { id: `bot-edit-${bot.id}`, group: 'bots', icon: 'planet', ...row('cmdEditBot'), run: () => bots?.edit(bot) },
      { id: `bot-chat-${bot.id}`, group: 'bots', icon: 'thread', ...row('botChatWith'), run: () => bots?.chat(bot) },
    );
  }

  // Each room: edit it, or start a new chat in it (a room with no members left has nobody to answer).
  const rooms = input.rooms;
  for (const room of rooms?.list ?? []) {
    const row = (key: MessageKey) => ({
      label: fillTemplate(translate(locale, key), { name: room.name }),
      alt: [fillTemplate(translate(other, key), { name: room.name })],
      bot: { name: room.name, template: translate(locale, key), avatar: 'room' },
    });
    commands.push({ id: `room-edit-${room.id}`, group: 'rooms', icon: 'constellation', ...row('cmdEditRoom'), run: () => rooms?.edit(room) });
    if (room.memberIds.length > 0) {
      commands.push({ id: `room-chat-${room.id}`, group: 'rooms', icon: 'thread', ...row('roomChatIn'), run: () => rooms?.chat(room) });
    }
  }

  // Each routine opens its editor, found by its name (the template's words in either language too).
  const routines = input.routines;
  for (const routine of routines?.list ?? []) {
    commands.push({
      id: `routine-edit-${routine.id}`,
      group: 'routines',
      icon: 'comet',
      label: fillTemplate(translate(locale, 'cmdEditRoutine'), { name: routine.name }),
      alt: [fillTemplate(translate(other, 'cmdEditRoutine'), { name: routine.name })],
      bot: { name: routine.name, template: translate(locale, 'cmdEditRoutine'), avatar: 'routine' },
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
