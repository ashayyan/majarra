import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocale, useSetLocale, useT } from './i18n';
import { Starfield, Suhail } from './sprites';
import { useTheme } from './theme';
import type { BotSummary, JobView, MajarraBridge, RoomSummary, RoutineFired, RoutineSummary, ThreadSummary } from './bridge';
import { EMPTY_GALAXY, fillTemplate, isWorkingBot, type BotView, type GalaxyView, type RoomView } from './galaxy/model';
import { GalaxyRail, type RoutineView } from './shell/GalaxyRail';
import { Topbar } from './shell/Topbar';
import { useDrawerWidth, useShellLayout } from './shell/useShellLayout';
import { RailDrawer } from './shell/RailDrawer';
import { useTodayUsage } from './shell/useTodayUsage';
import { ThreadList } from './ThreadList';
import { ChatView } from './chat/ChatView';
import { EngineGate } from './engines/EngineGate';
import type { KeyAction } from './keymap/keymap';
import { focusComposer, threadScope, useKeymap } from './keymap/useKeymap';
import { ShortcutsSheet } from './keymap/ShortcutsSheet';
import { CommandPalette } from './palette/CommandPalette';
import { appCommands } from './palette/appCommands';
import { createRunPanelStore, RunPanel } from './runpanel/RunPanel';

/** What the main column shows: the conversation, or the usage screen (P1-F3) or logbook (P4-F1) over it. */
type MainView = 'chat' | 'usage' | 'logbook' | 'connections' | 'settings' | 'pipeline' | 'team' | 'documents' | 'meetings' | 'trophies';
import type { BotEditorDone } from './bots/BotEditor';
import { useBots } from './bots/useBots';
import type { RoomEditorDone } from './rooms/RoomEditor';
import { useRooms } from './rooms/useRooms';
import type { Speaker } from './rooms/RoomSky';
import type { RoomChat } from './chat/ChatView';
import { useOnboarding } from './onboarding/useOnboarding';
import { GalaxyHome } from './galaxy/GalaxyHome';
import { TrophyUnlock } from './trophies/TrophyUnlock';
import { useTrophies } from './trophies/useTrophies';
import { useSkyLive } from './galaxy/useSkyLive';
import { useBotSpend } from './galaxy/useBotSpend';
import type { MessageKey } from './i18n';
import type { RoutineEditorDone, RoutineStart } from './routines/RoutineEditor';
import { RoutineNotices } from './routines/RoutineNotices';
import { JobNotices } from './jobs/JobNotices';
import { UpdateNotice } from './settings/UpdateNotice';
import { OfferNotices } from './offers/OfferNotices';
import { BriefCard } from './brief/BriefCard';
import { useRoutines } from './routines/useRoutines';
import { PcBar } from './pc/PcBar';
import { GodModeBar } from './godmode/GodModeBar';
import { RecordingBar } from './skills/RecordingBar';
import { setRecordedDraft } from './skills/recorded-draft';
import { onAskBarDraft, onAskBarOpen } from './askbar/api';
import { onDeepLink, takeDeepLink, type DeepLinkView } from './links/deepLinks';
import type { Token } from './sprites/art';
import { preloadScreensWhenIdle } from './lazyScreen';
// Speed pass (2026-12-17): screens, editors and panels not on screen at start (screens.ts).
import {
  MemoryPanel,
  UsageScreen,
  LogbookScreen,
  TrophiesScreen,
  ConnectionsScreen,
  SettingsScreen,
  PipelineScreen,
  TeamScreen,
  DocumentsScreen,
  MeetingsScreen,
  BotEditor,
  RoomEditor,
  RoutineEditor,
  Onboarding,
} from './screens';

interface OpenChat {
  /** Bumped when the person opens another thread or a new chat, so the view starts fresh. */
  view: number;
  threadId: string | null;
  title?: string;
  /** Opened from the keyboard or the palette: put the cursor in its composer once it shows. */
  focusComposer?: boolean;
  /** P2-F2: a new chat with this bot; its first prompt creates the thread with the bot's id. */
  bot?: { id: string; name: string };
  /** P2-F2: a room's thread, or a new chat in the room (its first prompt creates the thread with the roomId). */
  roomId?: string;
  /** P5-F2: text the new composer starts with (the welcome's starter suggestion). */
  draft?: string;
  /** P2-F1: opened as the galaxy (palette): focus goes to the sky, not the composer. */
  focusGalaxy?: boolean;
}

interface AppProps {
  /** window.majarra inside Electron; null on a plain Vite page. */
  bridge?: MajarraBridge | null;
  /**
   * Rooms, today's usage and (until bot.list answers) bots. With the app bridge the rail shows the
   * bots bot.list gives (P2-F2), taking only their run state from here; the dev page passes SAMPLE_GALAXY.
   */
  galaxy?: GalaxyView;
  /** Kill switch from the header button, the palette and Ctrl+Shift+. Default: run.stopAll. */
  onStopAll?: () => void;
  /**
   * Esc in the thread: cancel the running turn of this thread (null: a new chat not yet sent).
   * Default: run.cancel for that thread.
   */
  onCancelRun?: (threadId: string | null) => void;
}

/**
 * Kill switch (P1-B7). Main stops every run and process; each running reply then ends with its
 * own `result: cancelled` event, which the chat shows. No toast: the stopped replies say it.
 * A failed call changes nothing on screen and is never thrown.
 */
const stopAllVia = (bridge: MajarraBridge | null) => () => {
  if (bridge) void bridge.invoke('run.stopAll', {}).catch(() => undefined);
};
const cancelRunVia = (bridge: MajarraBridge | null) => (threadId: string | null) => {
  if (bridge && threadId) void bridge.invoke('run.cancel', { threadId }).catch(() => undefined);
};

export function App({
  bridge = null,
  galaxy = EMPTY_GALAXY,
  onStopAll = stopAllVia(bridge),
  onCancelRun = cancelRunVia(bridge),
}: AppProps) {
  const t = useT();
  const locale = useLocale();
  const setLocale = useSetLocale();
  const [theme, toggleTheme] = useTheme();
  const layout = useShellLayout();
  const drawerWidth = useDrawerWidth();
  const [drawerOpen, setDrawerOpen] = useState(false);
  // Widening past the drawer breakpoint closes it, so narrowing again doesn't bring it back unasked.
  if (drawerOpen && !drawerWidth) setDrawerOpen(false);
  const [chat, setChat] = useState<OpenChat>({ view: 0, threadId: null });
  const [reloadKey, setReloadKey] = useState(0);
  const refreshList = () => setReloadKey((n) => n + 1);
  // Speed pass: fetch the terminal's code (left out of the start) once the shell is up and the window is idle.
  useEffect(() => preloadScreensWhenIdle(), []);
  const [threads, setThreads] = useState<readonly ThreadSummary[]>([]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  // P2-F3: what Majarra remembers. Needs the app bridge (memory lives in main).
  const [memoryOpen, setMemoryOpen] = useState(false);
  const openMemory = bridge ? () => setMemoryOpen(true) : undefined;
  // P2-F2: bots from main (bot.list) and the editor sheet; null bot = a new one.
  const botsState = useBots(bridge);
  const [editor, setEditor] = useState<{ bot: BotSummary | null } | null>(null);
  const [botStatus, setBotStatus] = useState('');
  const liveBots = bridge ? botsState.bots : null;
  // P2-F1: who is working or waiting, live from run.event; the galaxy prop still lends the dev page's demo states.
  const sky = useSkyLive(bridge, threads);
  const railBots: readonly BotView[] = useMemo(
    () =>
      liveBots
        ? liveBots.map((b) => ({
            id: b.id,
            name: b.name,
            color: b.avatar,
            state: sky.states.get(b.id) ?? galaxy.bots.find((g) => g.id === b.id)?.state ?? 'idle',
          }))
        : galaxy.bots,
    [liveBots, sky.states, galaxy.bots],
  );
  const openEditor = (bot: BotSummary | null) => {
    setBotStatus('');
    setEditor({ bot });
  };
  const chatWithBot = (bot: BotSummary) =>
    setChat((c) => ({ view: c.view + 1, threadId: null, bot: { id: bot.id, name: bot.name }, focusComposer: true }));
  const botDone = (done: BotEditorDone) => {
    botsState.reload();
    // A bot's name, planet or delete changes the rooms it sits in.
    reloadRooms();
    switch (done.kind) {
      case 'created':
        setBotStatus(fillTemplate(t('botCreated'), { name: done.bot.name }));
        break;
      case 'saved':
        setBotStatus(fillTemplate(t('botSaved'), { name: done.bot.name }));
        // A new chat with it not sent yet shows the new name.
        setChat((c) => (c.bot?.id === done.bot.id ? { ...c, bot: { id: done.bot.id, name: done.bot.name } } : c));
        break;
      case 'deleted':
        setBotStatus(fillTemplate(t(done.archived ? 'botDeleted' : 'botRemoved'), { name: done.bot.name }));
        // A new chat with it not sent yet can no longer be created: start a plain one.
        setChat((c) => (c.bot?.id === done.bot.id && !c.threadId ? { view: c.view + 1, threadId: null } : c));
        refreshList();
        refocusAdd.current = true;
        break;
      case 'imported':
        setBotStatus(fillTemplate(t('botPackImported'), { title: done.title }));
        break;
      case 'gone':
        setBotStatus(t('botGone'));
        break;
    }
  };
  const findBot = (id: string) => liveBots?.find((b) => b.id === id);

  // P2-F2: rooms from main (room.list) and the room editor; null room = a new one.
  const { rooms: roomList, reload: reloadRooms } = useRooms(bridge);
  const liveRooms = bridge ? roomList : null;
  const [roomEditor, setRoomEditor] = useState<{ room: RoomSummary | null } | null>(null);
  const [roomStatus, setRoomStatus] = useState('');
  const railRooms: readonly RoomView[] = liveRooms
    ? liveRooms.map((r) => ({ id: r.id, name: r.name, botIds: r.memberIds }))
    : galaxy.rooms;
  const findRoom = (id: string) => liveRooms?.find((r) => r.id === id);
  const speakers: readonly Speaker[] = useMemo(
    () => (liveBots ?? []).map((b) => ({ id: b.id, name: b.name, avatar: b.avatar })),
    [liveBots],
  );
  const openRoomEditor = (room: RoomSummary | null) => {
    setRoomStatus('');
    setRoomEditor({ room });
  };
  const chatInRoom = (room: RoomSummary) => {
    setView('chat');
    setChat((c) => ({ view: c.view + 1, threadId: null, roomId: room.id, focusComposer: true }));
  };
  /** The open chat's room as ChatView shows it; an archived room still labels who spoke. */
  const openRoomId = chat.roomId;
  const openRoom = useMemo((): RoomChat | undefined => {
    if (!openRoomId) return undefined;
    const room = roomList?.find((r) => r.id === openRoomId);
    if (!room) return { id: openRoomId, name: '', members: [], leadId: null };
    const members = room.memberIds.flatMap((id) => speakers.filter((s) => s.id === id));
    return { id: room.id, name: room.name, members, leadId: room.leadBotId };
  }, [openRoomId, roomList, speakers]);
  const roomDone = (done: RoomEditorDone) => {
    reloadRooms();
    switch (done.kind) {
      case 'created':
        setRoomStatus(fillTemplate(t('roomCreated'), { name: done.room.name }));
        break;
      case 'saved':
        setRoomStatus(fillTemplate(t('roomSaved'), { name: done.room.name }));
        break;
      case 'deleted':
        setRoomStatus(fillTemplate(t(done.archived ? 'roomDeleted' : 'roomRemoved'), { name: done.room.name }));
        // A new chat in it not sent yet can no longer be created: start a plain one.
        setChat((c) => (c.roomId === done.room.id && !c.threadId ? { view: c.view + 1, threadId: null } : c));
        refreshList();
        refocusRoomAdd.current = true;
        break;
      case 'gone':
        setRoomStatus(t('roomGone'));
        break;
    }
  };
  const refocusRoomAdd = useRef(false);
  useEffect(() => {
    if (!refocusRoomAdd.current) return;
    refocusRoomAdd.current = false;
    if (document.activeElement === document.body) document.querySelector<HTMLElement>('[data-room-add]')?.focus();
  }, [liveRooms]);
  // P5-F4: routines from main (routine.list) and the routine editor; null routine = a new one.
  const { routines: routineList, reload: reloadRoutines } = useRoutines(bridge);
  const routinesShown = bridge !== null && liveBots !== null && liveRooms !== null;
  const liveRoutines = useMemo(() => (routinesShown ? (routineList ?? []) : null), [routinesShown, routineList]);
  const [routineEditor, setRoutineEditor] = useState<{ routine: RoutineSummary | null; start?: RoutineStart } | null>(null);
  const [routineStatus, setRoutineStatus] = useState('');
  const railRoutines: readonly RoutineView[] = useMemo(
    () =>
      (liveRoutines ?? []).map((r): RoutineView => {
        const bot = r.botId ? liveBots?.find((b) => b.id === r.botId) : undefined;
        const room = r.roomId ? liveRooms?.find((x) => x.id === r.roomId) : undefined;
        const stars = room?.memberIds.flatMap((id) => (liveBots ?? []).filter((b) => b.id === id)).map((b): Token => `var(--art-${b.avatar})`);
        return {
          id: r.id,
          name: r.name,
          enabled: r.enabled,
          target: bot ? { kind: 'bot', color: bot.avatar } : room ? { kind: 'room', colors: stars ?? [] } : { kind: 'none' },
          targetName: bot?.name ?? room?.name ?? null,
          nextRunAt: r.nextRunAt,
          lastStatus: r.lastStatus,
        };
      }),
    [liveRoutines, liveBots, liveRooms],
  );
  const openRoutineEditor = (routine: RoutineSummary | null) => {
    setRoutineStatus('');
    setRoutineEditor({ routine });
  };
  const findRoutine = (id: string) => liveRoutines?.find((r) => r.id === id);
  const routineDone = (done: RoutineEditorDone) => {
    reloadRoutines();
    switch (done.kind) {
      case 'created':
        setRoutineStatus(fillTemplate(t('routineCreated'), { name: done.routine.name }));
        break;
      case 'saved':
        setRoutineStatus(fillTemplate(t('routineSaved'), { name: done.routine.name }));
        break;
      case 'deleted':
        setRoutineStatus(fillTemplate(t('routineDeleted'), { name: done.routine.name }));
        refocusRoutineAdd.current = true;
        break;
      case 'gone':
        setRoutineStatus(t('routineGone'));
        break;
    }
  };
  const refocusRoutineAdd = useRef(false);
  useEffect(() => {
    if (!refocusRoutineAdd.current) return;
    refocusRoutineAdd.current = false;
    if (document.activeElement === document.body) document.querySelector<HTMLElement>('[data-routine-add]')?.focus();
  }, [routineList]);
  /** AC10: Open on a routine's notice shows the thread that firing used. */
  const openFired = (fired: RoutineFired) => {
    if (!fired.threadId) return;
    const roomId = (routineList ?? []).find((r) => r.id === fired.routineId)?.roomId ?? null;
    setView('chat');
    setChat((c) => ({ view: c.view + 1, threadId: fired.threadId, title: fired.name, focusComposer: true, ...(roomId && { roomId }) }));
    refreshList();
  };

  // After a delete the rail re-renders; if the New bot button focus went to was replaced (the
  // last bot left: the empty state's button takes its place), focus the new one.
  const refocusAdd = useRef(false);
  useEffect(() => {
    if (!refocusAdd.current) return;
    refocusAdd.current = false;
    if (document.activeElement === document.body) document.querySelector<HTMLElement>('[data-bot-add]')?.focus();
  }, [liveBots]);

  // P5-F2: the first-run welcome, once per profile (main keeps the state), reopened from the palette.
  const onboarding = useOnboarding(bridge);
  const finishOnboarding = (starter: string) => {
    onboarding.finish();
    setView('chat');
    setChat((c) => ({ view: c.view + 1, threadId: null, focusComposer: true, draft: starter }));
  };

  // P1-B5: today's ledger totals from main, live; the galaxy's numbers until main answers.
  const today = useTodayUsage(bridge, galaxy.today);
  const agentStates = [...sky.states.values()];
  const runningAgents = agentStates.filter(isWorkingBot).length;
  const waitingAgents = agentStates.filter((state) => state === 'waiting').length;
  // UX-4: the open thread's run, as ChatView derived it. One store for the app's life.
  const [runPanel] = useState(createRunPanelStore);
  // P1-F3: the usage screen covers the chat without unmounting it, so a reply keeps streaming.
  const [view, setView] = useState<MainView>('chat');
  // Opening a chat or an editor from outside the drawer (a Majarra link, Quick Ask, a notice) closes it too,
  // so the modal never covers where the person was sent. Only a change closes it; nothing reopens it.
  const navKey = [view, chat.view, chat.threadId, editor !== null, roomEditor !== null, routineEditor !== null, memoryOpen].join('|');
  const [drawerNav, setDrawerNav] = useState(navKey);
  if (drawerNav !== navKey) {
    setDrawerNav(navKey);
    if (drawerOpen) setDrawerOpen(false);
  }
  const openUsage = bridge ? () => setView('usage') : undefined;
  // P4-F1: the logbook (audit log) covers the chat the same way; from the palette or the run panel.
  const openLogbook = bridge ? () => setView('logbook') : undefined;
  // P6-F1: connected apps cover the chat the same way; from the palette.
  const openConnections = bridge ? () => setView('connections') : undefined;
  // P12-F3: settings cover the chat the same way; from the palette.
  const openSettings = bridge ? () => setView('settings') : undefined;
  const openPipeline = bridge ? () => setView('pipeline') : undefined;
  // Model teams: roles with their own engine, model, effort and cap; from the palette.
  const openTeam = bridge ? () => setView('team') : undefined;
  // P12-O3b: what the bots delivered, to review before keeping; from the palette.
  const openDocuments = bridge ? () => setView('documents') : undefined;
  // P7-F1: each request opens the open chat's git copy panel (a saved chat outside a room only).
  const [codeRequest, setCodeRequest] = useState(0);
  // P7-F3: Ctrl+Shift+G opens the changes of the open chat, only when it already has its copy.
  const [changesRequest, setChangesRequest] = useState(0);
  // P7-F3: the keyboard shortcuts sheet (Ctrl+/ or the palette).
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  // The skills pop-up asked for from the palette; the chat shows it over its composer.
  const [skillsAsked, setSkillsAsked] = useState(false);
  /** The one place skills are listed (Dec 17 tidy-up): the pop-up over the chat. */
  const openSkillsPopup = () => {
    setView('chat');
    setSkillsAsked(true);
  };
  const openMeetings = bridge ? () => setView('meetings') : undefined;
  // Trophies and the season pass (2026-12-17): from the rail's foot, the palette, or a new star's notice.
  const trophies = useTrophies(bridge);
  const openTrophies = bridge ? () => setView('trophies') : undefined;
  // Back from the usage screen or logbook: the cursor goes to the message box once the chat shows again.
  const [usageClosed, setUsageClosed] = useState(0);
  const closeUsage = () => {
    setView('chat');
    setUsageClosed((n) => n + 1);
  };
  useEffect(() => {
    if (usageClosed > 0) focusComposer();
  }, [usageClosed]);

  // A draft in a new chat, from the ask bar, an offer or the morning brief. Nothing is sent until
  // the person sends it.
  const startDraft = useCallback((text: string) => {
    setView('chat');
    setChat((c) => ({ view: c.view + 1, threadId: null, focusComposer: true, draft: text }));
  }, []);

  // P12-B1: text typed in the ask bar arrives as a new chat's draft. Nothing is sent until the
  // person sends it here, so the hotkey never starts a run by itself.
  useEffect(() => {
    if (!bridge) return undefined;
    return onAskBarDraft(bridge, startDraft);
  }, [bridge, startDraft]);

  // P12-B4: "Open in Majarra" from the bar shows the chat it started, with its answer.
  useEffect(() => {
    if (!bridge) return undefined;
    return onAskBarOpen(bridge, (threadId) => {
      setView('chat');
      setChat((c) => ({ view: c.view + 1, threadId, focusComposer: true }));
    });
  }, [bridge]);

  // UX-10: the brief is Home's first card, so "Show today's brief" and its notification open Home with it unfolded.
  const [briefReveal, setBriefReveal] = useState(false);
  const showBrief = useCallback(() => {
    setView('chat');
    setDrawerOpen(false);
    // Already on Home: keep the chat view as it is, so a message being typed there stays.
    setChat((c) => (c.threadId || c.bot || c.roomId ? { view: c.view + 1, threadId: null } : c));
    setBriefReveal(true);
  }, []);

  // P12-I5: a `majarra://` link opens a bot's chat, a chat, the chat that holds a job, or a new
  // chat with a draft. It never sends: the draft waits in the composer for the person to send.
  const botsForLinks = useRef(liveBots);
  useEffect(() => {
    botsForLinks.current = liveBots;
  }, [liveBots]);
  const openDeepLink = useCallback((link: DeepLinkView) => {
    if (link.kind === 'brief') {
      showBrief();
      return;
    }
    const known = (id: string | undefined) => (id ? botsForLinks.current?.find((b) => b.id === id) : undefined);
    setView('chat');
    if (link.kind === 'chat' || link.kind === 'job') {
      setChat((c) => ({ view: c.view + 1, threadId: link.threadId, focusComposer: true }));
      return;
    }
    // A bot Majarra does not have (deleted, or from another PC) opens a plain new chat instead.
    const bot = known(link.botId);
    const draft = link.kind === 'new' ? link.text : undefined;
    setChat((c) => ({
      view: c.view + 1,
      threadId: null,
      focusComposer: true,
      ...(bot && { bot: { id: bot.id, name: bot.name } }),
      ...(draft !== undefined && { draft }),
    }));
  }, [showBrief]);
  useEffect(() => {
    if (!bridge) return undefined;
    return onDeepLink(bridge, openDeepLink);
  }, [bridge, openDeepLink]);
  // The link that started Majarra waits in main until the bot list is here to name its bot.
  const botsKnown = liveBots !== null || botsState.failed;
  useEffect(() => {
    if (!bridge || !botsKnown) return;
    void takeDeepLink(bridge).then((link) => {
      if (link) openDeepLink(link);
    });
  }, [bridge, botsKnown, openDeepLink]);

  // A thread opened or a chat started from the keyboard puts the cursor in the new composer,
  // once the chat view for it is on screen.
  useEffect(() => {
    if (chat.focusComposer) focusComposer();
  }, [chat.view, chat.focusComposer]);
  useEffect(() => {
    if (chat.focusGalaxy) document.querySelector<HTMLElement>('.galaxy-list [tabindex="0"]')?.focus();
  }, [chat.view, chat.focusGalaxy]);

  // P2-F1: the galaxy is home: a plain new chat with nothing sent shows it above the composer.
  const atHome = bridge !== null && view === 'chat' && !chat.threadId && !chat.bot && !chat.roomId;
  const spend = useBotSpend(atHome ? bridge : null, threads);
  const [greeting] = useState<MessageKey>(() =>
    new Date().getHours() < 12 ? 'galaxyHomeMorning' : 'galaxyHomeEvening',
  );
  const openGalaxy = () => {
    setView('chat');
    setChat((c) => ({ view: c.view + 1, threadId: null, focusGalaxy: true }));
  };

  /** P11-B2: Open on a job's notice shows the thread the job works on. */
  const openJobThread = (job: JobView) => {
    // Its thread is the chat under the usage screen or logbook: uncover it, keeping its draft.
    if (job.threadId === chat.threadId) {
      if (view !== 'chat') closeUsage();
      return;
    }
    const thread = threads.find((t) => t.id === job.threadId);
    if (thread) return openThread(thread);
    setView('chat');
    setChat((c) => ({ view: c.view + 1, threadId: job.threadId, focusComposer: true }));
    refreshList();
  };

  const openThread = (thread: ThreadSummary) => {
    setView('chat');
    setChat((c) => ({
      view: c.view + 1,
      threadId: thread.id,
      title: thread.title,
      focusComposer: true,
      ...(thread.roomId && { roomId: thread.roomId }),
    }));
  };
  /** P12-H4: a pipeline started; its first step's chat opens and the rail picks up the rest. */
  const openPipelineChat = (threadIds: readonly string[]) => {
    const first = threadIds[0];
    if (first === undefined) return;
    setView('chat');
    setChat((c) => ({ view: c.view + 1, threadId: first, focusComposer: true }));
    refreshList();
  };
  const newChat = () => {
    setView('chat');
    setChat((c) => ({ view: c.view + 1, threadId: null, focusComposer: true }));
  };

  useKeymap((action: KeyAction) => {
    switch (action.type) {
      case 'palette':
        setPaletteOpen(true);
        return true;
      case 'stopAll':
        onStopAll();
        return true;
      case 'newChat':
        if (!bridge) return false;
        newChat();
        return true;
      case 'thread': {
        const thread = bridge ? threads[action.index] : undefined;
        if (!thread) return false;
        openThread(thread);
        return true;
      }
      case 'stepThread': {
        if (!bridge || threads.length === 0) return false;
        const at = threads.findIndex((th) => th.id === chat.threadId);
        const next = at < 0 ? (action.by > 0 ? 0 : threads.length - 1) : (at + action.by + threads.length) % threads.length;
        const thread = threads[next];
        if (!thread) return false;
        openThread(thread);
        return true;
      }
      case 'focusComposer':
        if (focusComposer()) return true;
        if (!bridge || view === 'chat') return false;
        // From a screen that covers the chat: back to the chat, cursor in the box.
        closeUsage();
        return true;
      case 'openChanges':
        if (!bridge || view !== 'chat' || !chat.threadId || openRoom) return false;
        setChangesRequest((n) => n + 1);
        return true;
      case 'shortcuts':
        setShortcutsOpen(true);
        return true;
      case 'cancelRun':
        onCancelRun(chat.threadId);
        return true;
    }
  });


  const rail = (foldable: boolean) => (
      <GalaxyRail
        foldable={foldable}
        bots={railBots}
        rooms={railRooms}
        memoryOpen={memoryOpen}
        nav={{
          onSearch: () => setPaletteOpen(true),
          searchOpen: paletteOpen,
          onNewChat: bridge ? newChat : undefined,
          places: {
            ...(openUsage ? { usage: openUsage } : {}),
            ...(openTrophies ? { trophies: openTrophies } : {}),
            ...(openConnections ? { connections: openConnections } : {}),
            ...(openSettings ? { settings: openSettings } : {}),
          },
          current: view,
        }}
        {...(openMemory ? { onOpenMemory: openMemory } : {})}
        {...(liveBots
          ? {
              botActions: {
                onAdd: () => openEditor(null),
                onEdit: (id: string) => {
                  const bot = findBot(id);
                  if (bot) openEditor(bot);
                },
                onChat: (id: string) => {
                  const bot = findBot(id);
                  if (bot) chatWithBot(bot);
                },
                status: botStatus,
                open: editor ? (editor.bot?.id ?? 'new') : null,
              },
            }
          : {})}
        {...(liveRooms && liveBots
          ? {
              roomActions: {
                onAdd: () => openRoomEditor(null),
                onEdit: (id: string) => {
                  const room = findRoom(id);
                  if (room) openRoomEditor(room);
                },
                onChat: (id: string) => {
                  const room = findRoom(id);
                  if (room) chatInRoom(room);
                },
                status: roomStatus,
                open: roomEditor ? (roomEditor.room?.id ?? 'new') : null,
              },
            }
          : {})}
        {...(liveRoutines
          ? {
              routines: railRoutines,
              routineActions: {
                onAdd: () => openRoutineEditor(null),
                onEdit: (id: string) => {
                  const routine = findRoutine(id);
                  if (routine) openRoutineEditor(routine);
                },
                status: routineStatus,
                open: routineEditor ? (routineEditor.routine?.id ?? 'new') : null,
              },
            }
          : {})}
      >
        <ThreadList
          bridge={bridge}
          selectedId={chat.threadId}
          reloadKey={reloadKey}
          onLoaded={setThreads}
          onSelect={
            bridge
              ? (thread) => {
                  setView('chat');
                  setChat((c) => ({
                    view: c.view + 1,
                    threadId: thread.id,
                    title: thread.title,
                    ...(thread.roomId && { roomId: thread.roomId }),
                  }));
                }
              : undefined
          }
        />
      </GalaxyRail>
  );

  return (
    <div className={`shell shell--${layout}`} data-view={view}>
      <div className="sky" aria-hidden="true">
        <Starfield scale={4} />
      </div>

      <Topbar
        today={today}
        runningAgents={runningAgents}
        waitingAgents={waitingAgents}
        onStopAll={onStopAll}
        paletteOpen={paletteOpen}
        onOpenPalette={() => setPaletteOpen(true)}
        {...(openUsage ? { onOpenUsage: openUsage } : {})}
        usageOpen={view === 'usage'}
        onOpenMenu={drawerWidth ? () => setDrawerOpen(true) : undefined}
        menuOpen={drawerOpen}
      />

      <PcBar bridge={bridge} />
      <GodModeBar bridge={bridge} />
      <RecordingBar bridge={bridge} onDraft={() => setMemoryOpen(true)} />

      {rail(layout === 'wide')}
      <RailDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)}>
        {rail(true)}
      </RailDrawer>

      {/* Esc cancels a run only while the thread is on screen; on the usage screen or logbook it goes back. */}
      <main className="content" data-view={view} {...(view === 'chat' ? threadScope : {})}>
        {bridge && view === 'usage' && <UsageScreen bridge={bridge} today={today} onClose={closeUsage} />}
        {bridge && view === 'logbook' && (
          <LogbookScreen bridge={bridge} bots={liveBots} rooms={liveRooms} threads={threads} onClose={closeUsage} />
        )}
        {bridge && view === 'connections' && <ConnectionsScreen bridge={bridge} onClose={closeUsage} />}
        {bridge && view === 'settings' && (
          <SettingsScreen
            bridge={bridge}
            onClose={closeUsage}
            theme={theme}
            onToggleTheme={toggleTheme}
            onShowBrief={showBrief}
            onOpenSkills={openSkillsPopup}
          />
        )}
        {bridge && view === 'pipeline' && (
          <PipelineScreen bridge={bridge} bots={liveBots ?? []} onClose={closeUsage} onStarted={openPipelineChat} />
        )}
        {bridge && view === 'team' && <TeamScreen bridge={bridge} bots={liveBots ?? []} onClose={closeUsage} onStarted={openPipelineChat} />}
        {bridge && view === 'documents' && <DocumentsScreen bridge={bridge} onClose={closeUsage} />}
        {bridge && view === 'meetings' && <MeetingsScreen bridge={bridge} onClose={closeUsage} />}
        {bridge && view === 'trophies' && <TrophiesScreen trophies={trophies} bots={railBots} onClose={closeUsage} />}
        {bridge && openTrophies && <TrophyUnlock trophies={trophies} paused={view === 'trophies'} onOpen={openTrophies} />}
        {bridge && <EngineGate bridge={bridge} />}
        {bridge ? (
          <ChatView
            key={chat.view}
            bridge={bridge}
            threadId={chat.threadId}
            title={chat.title}
            // Same view, no remount: the first prompt keeps streaming into it.
            onThreadCreated={(threadId) => {
              setChat((c) => ({ ...c, threadId }));
              refreshList();
            }}
            onActivity={refreshList}
            onNewChat={() => setChat((c) => ({ view: c.view + 1, threadId: null }))}
            onRunSnapshot={runPanel.set}
            bot={chat.threadId ? undefined : chat.bot}
            room={openRoom}
            speakers={speakers}
            initialDraft={chat.draft}
            codeRequest={codeRequest}
            changesRequest={changesRequest}
            onOpenConnections={openConnections}
            skillsAsked={skillsAsked}
            onSkillsClosed={() => setSkillsAsked(false)}
            onOpenHelp={() => setShortcutsOpen(true)}
            home={
              atHome
                ? {
                    title: t('galaxyHomeTitle'),
                    body: (
                      <>
                      <BriefCard bridge={bridge} onPlan={startDraft} reveal={briefReveal} onRevealed={() => setBriefReveal(false)} />
                      <GalaxyHome
                        greeting={t(greeting)}
                        bots={railBots}
                        rooms={railRooms}
                        threads={threads}
                        handoffs={sky.handoffs}
                        {...(trophies.state ? { look: trophies.state.equipped } : {})}
                        spend={spend}
                        onOpenMemory={openMemory}
                        memoryOpen={memoryOpen}
                        onOpenThread={openThread}
                        onChatBot={(id) => {
                          const bot = findBot(id);
                          if (bot) chatWithBot(bot);
                        }}
                        onEditBot={(id) => {
                          const bot = findBot(id);
                          if (bot) openEditor(bot);
                        }}
                        onChatRoom={(id) => {
                          const room = findRoom(id);
                          if (room) chatInRoom(room);
                        }}
                        onAddBot={liveBots ? () => openEditor(null) : undefined}
                      />
                      <CompletedScheduledWork routines={liveRoutines ?? []} />
                      </>
                    ),
                  }
                : undefined
            }
          />
        ) : (
          <section className="card empty" aria-labelledby="empty-title">
            <Suhail scale={4} />
            <h2 id="empty-title" className="title">
              {t('noBotsYet')}
            </h2>
            <p className="sand">{t('noBotsHint')}</p>
            {/* No app bridge, no bots: they live in main. Say where to add them instead. */}
            <button type="button" className="btn btn-primary" aria-disabled="true" aria-describedby="add-bot-app">
              {t('addFirstBot')}
            </button>
            <p id="add-bot-app" className="muted small">
              {t('botsNeedApp')}
            </p>
            <p className="muted small">{t('suhailGreeting')}</p>
          </section>
        )}
      </main>

      {/* Run panel / Activity view (UX-4): side panel, folding panel or drawer by window width. */}
      <div className="run-slot" data-slot="run-panel">
        <RunPanel store={runPanel} layout={layout} onStop={onCancelRun} {...(openLogbook ? { onOpenLogbook: openLogbook } : {})} />
      </div>

      {paletteOpen && (
        <CommandPalette
          onClose={() => setPaletteOpen(false)}
          commands={appCommands({
            locale,
            theme,
            threads: bridge ? threads : [],
            canChat: bridge !== null,
            newChat,
            focusComposer,
            openThread,
            toggleTheme,
            setLocale,
            stopAll: onStopAll,
            ...(bridge ? { openGalaxy } : {}),
            ...(openMemory ? { openMemory } : {}),
            ...(openUsage ? { openUsage } : {}),
            ...(openLogbook ? { openLogbook } : {}),
            ...(openConnections ? { openConnections } : {}),
            ...(openSettings ? { openSettings } : {}),
            ...(openPipeline && liveBots ? { openPipeline } : {}),
            ...(openTeam && liveBots ? { openTeam } : {}),
            ...(openDocuments ? { openDocuments } : {}),
            ...(bridge && view === 'chat' && chat.threadId && !openRoom ? { openCode: () => setCodeRequest((n) => n + 1) } : {}),
            ...(openMeetings ? { openMeetings } : {}),
            ...(openTrophies ? { openTrophies } : {}),
            openShortcuts: () => setShortcutsOpen(true),
            ...(bridge
              ? {
                  openSkills: openSkillsPopup,
                }
              : {}),
            ...(bridge ? { showWelcome: onboarding.reopen } : {}),
            ...(liveBots ? { bots: { list: liveBots, newBot: () => openEditor(null), edit: openEditor, chat: chatWithBot } } : {}),
            ...(liveRooms && liveBots
              ? { rooms: { list: liveRooms, newRoom: () => openRoomEditor(null), edit: openRoomEditor, chat: chatInRoom } }
              : {}),
            ...(liveRoutines
              ? { routines: { list: liveRoutines, newRoutine: () => openRoutineEditor(null), edit: openRoutineEditor } }
              : {}),
          })}
        />
      )}

      {shortcutsOpen && <ShortcutsSheet onClose={() => setShortcutsOpen(false)} />}

      {bridge && onboarding.open && (
        <Onboarding
          bridge={bridge}
          step={onboarding.open}
          onStep={onboarding.go}
          onSkip={onboarding.finish}
          onFinish={finishOnboarding}
          bots={liveBots}
          onRename={openEditor}
          {...(openMemory ? { onOpenMemory: openMemory } : {})}
          covered={memoryOpen || editor !== null}
        />
      )}

      {bridge && memoryOpen && (
        <MemoryPanel
          bridge={bridge}
          onClose={() => setMemoryOpen(false)}
          onRecord={() => setMemoryOpen(false)}
          onOpenSkills={() => {
            setMemoryOpen(false);
            openSkillsPopup();
          }}
          onTry={(draft) => {
            setMemoryOpen(false);
            startDraft(draft);
          }}
          onRoutine={(start) => {
            setMemoryOpen(false);
            setRoutineStatus('');
            setRoutineEditor({ routine: null, start });
          }}
        />
      )}

      {bridge && liveBots && editor && (
        <BotEditor
          bridge={bridge}
          bot={editor.bot}
          bots={liveBots}
          onDone={botDone}
          onClose={() => setEditor(null)}
          onNewChat={chatWithBot}
          onOpenSkills={openSkillsPopup}
        />
      )}

      {bridge && liveBots && roomEditor && (
        <RoomEditor
          bridge={bridge}
          room={roomEditor.room}
          bots={liveBots}
          onDone={roomDone}
          onClose={() => setRoomEditor(null)}
          onNewChat={chatInRoom}
        />
      )}

      {bridge && liveBots && liveRooms && routineEditor && (
        <RoutineEditor
          bridge={bridge}
          routine={routineEditor.routine}
          {...(routineEditor.start ? { start: routineEditor.start } : {})}
          bots={liveBots}
          rooms={liveRooms}
          onDone={(done) => {
            // P12-S7: a recording saved as a routine is done with; its draft goes.
            if (routineEditor.start && done.kind === 'created') setRecordedDraft(null);
            routineDone(done);
          }}
          onClose={() => setRoutineEditor(null)}
          onRan={() => {
            reloadRoutines();
            refreshList();
          }}
        />
      )}

      {bridge && (
        <div className="app-notices">
          <UpdateNotice bridge={bridge} />
          <RoutineNotices
            bridge={bridge}
            onOpen={openFired}
            quiet={(routineId) => (routineList ?? []).some((r) => r.id === routineId && !r.notify)}
            onFired={() => {
              reloadRoutines();
              refreshList();
            }}
          />
          <JobNotices bridge={bridge} openThreadId={view === 'chat' ? (chat.threadId ?? null) : null} onOpen={openJobThread} />
          <OfferNotices bridge={bridge} onTake={startDraft} />
        </div>
      )}
    </div>
  );
}

function CompletedScheduledWork({ routines }: { routines: readonly RoutineSummary[] }) {
  const t = useT();
  const count = routines.filter((r) => r.lastStatus === 'done').length;
  if (count === 0) return null;
  return <p className="home-completed">{fillTemplate(t('homeScheduledCompleted'), { count: String(count) })}</p>;
}
