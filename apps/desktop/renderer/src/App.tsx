import { useEffect, useMemo, useRef, useState } from 'react';
import { useT } from './i18n';
import { Planet } from './planets/Planet';
import { useHue } from './planets/useHue';
import type { BotSummary, MajarraBridge, RoutineFired, ThreadSummary } from './bridge';
import { EMPTY_GALAXY, type BotView, type GalaxyView, type RoomView } from './galaxy/model';
import { GalaxyHome } from './galaxy/GalaxyHome';
import { GodDoorContext, type ChatMaker } from './godmode/door';
import { HomeLists } from './galaxy/HomeLists';
import { useBotSpend } from './galaxy/useBotSpend';
import { useSkyLive } from './galaxy/useSkyLive';
import { approvalScope } from './approval/ApprovalCard';
import { NeverRuleContext } from './approval/neverRules';
import type { BoardTarget } from './boards/BoardsScreen';
import { BOARDS_READY } from './boards/ready';
import { BriefCard } from './brief/BriefCard';
import { ChatRowMenu } from './chat/ChatRowMenu';
import { onChatChange } from './chat/essentialsApi';
import { PutAwayNotices } from './chat/PutAwayNotices';
import { CHAT_READY } from './chat/ready';
import { ChatView, type RoomChat } from './chat/ChatView';
import { versionsOf } from './chat/Versions';
import { EngineGate } from './engines/EngineGate';
import type { FileViewRequest } from './fileview/api';
import { JobNotices } from './jobs/JobNotices';
import type { KeyAction } from './keymap/keymap';
import { focusComposer, threadScope, useKeymap } from './keymap/useKeymap';
import { ShortcutsSheet } from './keymap/ShortcutsSheet';
import { preloadScreensWhenIdle } from './lazyScreen';
import { LIBRARY_READY } from './library/ready';
import { OfferNotices } from './offers/OfferNotices';
import { useOnboarding } from './onboarding/useOnboarding';
import { CommandPalette } from './palette/CommandPalette';
import { appCommands } from './palette/appCommands';
import type { Speaker } from './rooms/RoomSky';
import { RoutineNotices } from './routines/RoutineNotices';
import { createRunPanelStore, RunPanel } from './runpanel/RunPanel';
import { MemoryPanel, Onboarding } from './screens';
import { UpdateNotice } from './settings/UpdateNotice';
import { NoticeTray } from './shell/NoticeTray';
import { useNeedsYou, type NeedsYou } from './shell/needsYou';
import { useAwayChats } from './shell/useAwayChats';
import { planInUse, usePlans } from './shell/planUse';
import type { SettingsGroup } from './settings/SettingsScreen';
import type { SettingsSpot } from './settings/shownPart';
import { Screens, type SettingsRequest } from './shell/Screens';
import { Sidebar } from './shell/Sidebar';
import type { SideActions } from './shell/sidePlaces';
import { StatusStrip } from './shell/StatusStrip';
import { TeamEditors } from './shell/TeamEditors';
import { TitleBar, TitleBarContext, useTitleBarHosts } from './shell/TitleBar';
import { useArrivals } from './shell/useArrivals';
import { useGodDoor } from './shell/useGodDoor';
import { useMinute } from './shell/useMinute';
import { openJobThread, useNavigation } from './shell/useNavigation';
import { useShellLayout } from './shell/useShellLayout';
import { useTeam, withId } from './shell/useTeam';
import { useTodayUsage } from './shell/useTodayUsage';
import { WorkPanel } from './shell/WorkPanel';
import { createWorkPanelStore, usePanelOpen, WorkPanelContext } from './shell/workPanelStore';
import { useFocusKept } from './states/useFocusKept';
import { ownChats, ThreadList } from './ThreadList';
import { TrophyUnlock } from './trophies/TrophyUnlock';
import { useTrophies } from './trophies/useTrophies';

interface AppProps {
  /** window.majarra inside Electron; null on a plain Vite page. */
  bridge?: MajarraBridge | null;
  /**
   * Rooms, today's usage and (until bot.list answers) bots. With the app bridge the sidebar shows the
   * bots bot.list gives (P2-F2), taking only their run state from here; the dev page passes SAMPLE_GALAXY.
   */
  galaxy?: GalaxyView;
  /** Kill switch from the title bar, the palette and Ctrl+Shift+. Default: run.stopAll. */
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

/** The window: the sidebar, the main surface with its title bar, and the work panel beside the chat. */
export function App({
  bridge = null,
  galaxy = EMPTY_GALAXY,
  onStopAll = stopAllVia(bridge),
  onCancelRun = cancelRunVia(bridge),
}: AppProps) {
  const t = useT();
  const layout = useShellLayout();
  const nav = useNavigation();
  const { chat, view } = nav;
  const [reloadKey, setReloadKey] = useState(0);
  const refreshList = () => setReloadKey((n) => n + 1);
  // A chat was named, pinned, put away or brought back.
  useEffect(() => (CHAT_READY && bridge ? onChatChange(bridge, (change) => change.what !== 'context' && setReloadKey((n) => n + 1)) : undefined), [bridge]);
  const [settings, setSettings] = useState<SettingsRequest>({ n: 0 });
  const openSettings = (group?: SettingsGroup, at?: SettingsSpot) => {
    setSettings(({ n }) => ({ n: n + 1, ...(group && { group }), ...(at && { at }) }));
    nav.show('settings');
  };
  const [boardTarget, setBoardTarget] = useState<BoardTarget | undefined>();
  const openBoards = (target?: BoardTarget) => {
    setBoardTarget(target);
    nav.show('boards');
  };
  const [libraryFile, setLibraryFile] = useState<FileViewRequest | undefined>();
  const openLibrary = (file?: FileViewRequest) => {
    setLibraryFile(file);
    nav.show('library');
  };
  // Speed pass: fetch the terminal's code (left out of the start) once the shell is up and the window is idle.
  useEffect(() => preloadScreensWhenIdle(), []);
  const [threads, setThreads] = useState<readonly ThreadSummary[]>([]);
  // Ctrl+1 to 9, the next chat and the palette pass over the chats of a team's roles.
  const own = useMemo(() => ownChats(threads), [threads]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  // P2-F3: what Majarra remembers. Needs the app bridge (memory lives in main).
  const [memoryOpen, setMemoryOpen] = useState(false);
  // P7-F3: the keyboard shortcuts sheet (Ctrl+/ or the palette).
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  // The skills pop-up asked for from outside the chat; the chat shows it over its composer.
  const [skillsAsked, setSkillsAsked] = useState(false);
  // P7-F1: each request opens the open chat's git copy panel (a saved chat outside a room only).
  const [codeRequest, setCodeRequest] = useState(0);
  // P7-F3: Ctrl+Shift+G opens the changes of the open chat, only when it already has its copy.
  const [changesRequest, setChangesRequest] = useState(0);

  const team = useTeam(bridge, nav, refreshList);
  const { bots: liveBots, rooms: liveRooms, routines: liveRoutines } = team;
  useArrivals(bridge, nav, liveBots, team.botsFailed);

  // P2-F1: who is working or waiting, live from run.event; the galaxy prop still lends the dev page's demo states.
  const away = useAwayChats(CHAT_READY ? bridge : null, threads, reloadKey);
  const sky = useSkyLive(bridge, threads, away);
  // A run in a chat the list does not have: its message brought it back from the archive, or it was
  // made elsewhere. The list is read again now, once per run, and not only when the run ends.
  const lookedFor = useRef(new Set<string>());
  useEffect(() => {
    const strangers = sky.runs.filter((r) => !lookedFor.current.has(r.runId) && !threads.some((x) => x.id === r.threadId));
    if (strangers.length === 0) return;
    strangers.forEach((r) => lookedFor.current.add(r.runId));
    refreshList();
  }, [sky.runs, threads]);
  const { needs, planRunning, helpers } = useNeedsYou(bridge, threads, sky.runs, away);
  const bots: readonly BotView[] = useMemo(
    () =>
      liveBots
        ? liveBots.map((b) => {
            // A plan that waits for the person has no run of its own.
            const need = needs.find((n) => n.botId === b.id);
            return {
              id: b.id,
              name: b.name,
              color: b.avatar,
              state: need ? 'waiting' : (sky.states.get(b.id) ?? galaxy.bots.find((g) => g.id === b.id)?.state ?? 'idle'),
              ...(need && { wait: need.wait }),
              helpers: helpers.get(b.id) ?? 0,
            };
          })
        : galaxy.bots,
    [liveBots, needs, helpers, sky.states, galaxy.bots],
  );
  const rooms: readonly RoomView[] = useMemo(
    () => (liveRooms ? liveRooms.map((r) => ({ id: r.id, name: r.name, botIds: r.memberIds })) : galaxy.rooms),
    [liveRooms, galaxy.rooms],
  );
  const speakers: readonly Speaker[] = useMemo(() => (liveBots ?? []).map((b) => ({ id: b.id, name: b.name, avatar: b.avatar })), [liveBots]);
  /** The open chat's room as ChatView shows it; an archived room still labels who spoke. */
  const openRoomId = chat.roomId;
  const openRoom = useMemo((): RoomChat | undefined => {
    if (!openRoomId) return undefined;
    const room = liveRooms?.find((r) => r.id === openRoomId);
    if (!room) return { id: openRoomId, name: '', members: [], leadId: null };
    const members = room.memberIds.flatMap((id) => speakers.filter((s) => s.id === id));
    return { id: room.id, name: room.name, members, leadId: room.leadBotId };
  }, [openRoomId, liveRooms, speakers]);
  // One bot's chat, and the work panel beside it, take that bot's hue.
  const chatBotId = threads.find((x) => x.id === chat.threadId)?.botId ?? chat.bot?.id;
  const chatAvatar = openRoom ? null : (speakers.find((s) => s.id === chatBotId)?.avatar ?? null);
  const chatHue = useHue(chatAvatar);

  // P1-B5: today's ledger totals from main, live; the galaxy's numbers until main answers.
  const today = useTodayUsage(bridge, galaxy.today);
  const now = useMinute();
  const plan = planInUse(usePlans(bridge, today), today, now);

  // UX-4: the open thread's run, as ChatView derived it. One store for the app's life, like the work panel's.
  const [runPanel] = useState(createRunPanelStore);
  const [panelStore] = useState(createWorkPanelStore);
  const titleHosts = useTitleBarHosts();
  const place = useMemo(
    () => ({ store: panelStore, chat: chat.threadId ?? `new-${chat.view}`, covered: view !== 'chat', onlyAsked: layout === 'narrow' }),
    [panelStore, chat.threadId, chat.view, view, layout],
  );

  // The sidebar is a drawer where it has no column of its own: under 760 px, and under 1100 while
  // the work panel has its place. Going anywhere closes it, from inside it or from outside (a
  // Majarra link, Quick Ask, a notice), so it never covers where the person was sent.
  const panelOpen = usePanelOpen(place);
  const mode = layout === 'narrow' || (layout === 'compact' && panelOpen) ? 'drawer' : 'column';
  const [drawerAsked, setDrawerOpen] = useState(false);
  const navKey = [view, chat.view, chat.threadId, nav.briefReveal, team.botEditor, team.roomEditor, team.routineEditor, memoryOpen, skillsAsked, paletteOpen, mode].map(String).join('|');
  const [drawerNav, setDrawerNav] = useState(navKey);
  if (drawerNav !== navKey) {
    setDrawerNav(navKey);
    if (drawerAsked) setDrawerOpen(false);
  }
  const drawerOpen = drawerAsked && mode === 'drawer';
  const panelCovers = panelOpen && layout === 'narrow';

  const running = sky.runs.length > 0 || planRunning;
  const trophies = useTrophies(bridge);
  /** The one place skills are listed (Dec 17 tidy-up): the pop-up over the chat. */
  const openSkills = () => {
    nav.show('chat');
    setSkillsAsked(true);
  };
  const openMemory = bridge ? () => setMemoryOpen(true) : undefined;
  const places: SideActions = bridge
    ? {
        ...(liveRoutines && { routines: () => nav.show('routines') }),
        ...(BOARDS_READY && { boards: () => openBoards() }),
        ...(LIBRARY_READY && { library: () => openLibrary() }),
        connections: () => nav.show('connections'),
        settings: () => openSettings(),
        memory: () => setMemoryOpen(true),
        skills: openSkills,
        ...(liveBots && { team: () => nav.show('team') }),
        logbook: () => nav.show('logbook'),
        trophies: () => nav.show('trophies'),
      }
    : {};

  // P5-F2: the first-run welcome, once per profile (main keeps the state), reopened from the palette.
  const onboarding = useOnboarding(bridge);

  // P2-F1: the galaxy is home: a plain new chat with nothing sent shows it above the composer.
  const atHome = bridge !== null && view === 'chat' && !chat.threadId && !chat.bot && !chat.roomId;
  const spend = useBotSpend(atHome ? bridge : null, threads);

  /** AC10: Open on a routine's notice shows the thread that firing used. */
  const openFired = (fired: RoutineFired) => {
    if (!fired.threadId) return;
    const roomId = liveRoutines?.find((r) => r.id === fired.routineId)?.roomId ?? null;
    nav.open({ threadId: fired.threadId, title: fired.name, focusComposer: true, ...(roomId && { roomId }) });
    refreshList();
  };
  /** A team started; its chat opens and the list picks up the rest. */
  const openStarted = (threadIds: readonly string[]) => {
    const first = threadIds[0];
    if (first === undefined) return;
    nav.open({ threadId: first, focusComposer: true });
    refreshList();
  };
  const openThreadId = (threadId: string) => {
    const thread = threads.find((x) => x.id === threadId) ?? away.find((x) => x.id === threadId);
    if (thread) nav.openThread(thread, false);
    else nav.open({ threadId });
  };
  const chatsGone = (ids: readonly string[]) => {
    if (chat.threadId && ids.includes(chat.threadId)) nav.newChat();
    refreshList();
  };
  const jump = useMemo(() => (chat.messageId === undefined ? undefined : { messageId: chat.messageId }), [chat]);
  /** What a chat's row in the sidebar can do besides opening it. */
  const chatMenu =
    CHAT_READY && bridge
      ? (thread: ThreadSummary) => (
          <ChatRowMenu
            bridge={bridge}
            thread={thread}
            onRename={refreshList}
            onDeleted={chatsGone}
          />
        )
      : undefined;
  /** A row under Needs you: its chat, at the question. */
  const openNeed = (need: NeedsYou) => {
    if (need.kind === 'approval' && need.threadId === chat.threadId) return nav.toQuestion();
    openThreadId(need.threadId);
    if (need.kind === 'plan') panelStore.show(need.threadId, 'plan');
    // A chat that is still to open gives the focus to its waiting card when nothing else has it.
    else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  };

  const chatMaker = useRef<ChatMaker | null>(null);
  const god = useGodDoor({
    bridge,
    maker: chatMaker,
    chat: view === 'chat' && !chat.roomId ? chat : null,
    botId: chatBotId ?? null,
    onOn: (threadId) => {
      nav.open({ threadId, focusComposer: true });
      refreshList();
    },
    onReport: () => panelStore.show(place.chat, 'plan'),
  });

  useFocusKept();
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
        nav.newChat();
        return true;
      case 'thread': {
        const thread = bridge ? own[action.index] : undefined;
        if (!thread) return false;
        nav.openThread(thread);
        return true;
      }
      case 'stepThread': {
        if (!bridge || own.length === 0) return false;
        // A role's chat counts as the chat it works for.
        const parent = threads.find((th) => th.id === chat.threadId)?.parentThreadId;
        const at = own.findIndex((th) => th.id === chat.threadId || th.id === parent);
        const next = at < 0 ? (action.by > 0 ? 0 : own.length - 1) : (at + action.by + own.length) % own.length;
        const thread = own[next];
        if (!thread) return false;
        nav.openThread(thread);
        return true;
      }
      case 'focusComposer':
        if (focusComposer()) return true;
        if (!bridge || view === 'chat') return false;
        // From a screen that covers the chat: back to the chat, cursor in the box.
        nav.back();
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

  // What works in the open chat now.
  const chatRun = sky.runs.find((r) => r.threadId === chat.threadId) ?? null;
  const editBot = withId(liveBots, (bot: BotSummary) => team.editBot(bot));
  const chatBot = withId(liveBots, team.chatWithBot);
  const chatRoom = withId(liveRooms, team.chatInRoom);
  /** A press on a planet: what waits for the person, else what it works on, else its latest chat, else a new one. */
  const openBot = (id: string) => {
    const need = needs.find((n) => n.botId === id);
    if (need) return openNeed(need);
    const at = sky.runs.find((r) => r.botId === id)?.threadId ?? threads.find((x) => x.botId === id && !x.roomId && !x.parentThreadId)?.id;
    if (at) openThreadId(at);
    else chatBot(id);
  };

  return (
    <WorkPanelContext value={place}>
      <TitleBarContext value={titleHosts}>
        <div
          className={`shell shell--${layout}`}
          data-view={view}
          data-side={mode}
          data-panel={panelOpen ? 'open' : 'shut'}
        >
          <StatusStrip bridge={bridge} onDraft={() => setMemoryOpen(true)} />
          <Sidebar
            bots={bots}
            rooms={rooms}
            threads={threads}
            runs={sky.runs}
            needs={needs}
            selectedId={view === 'chat' ? chat.threadId : null}
            onOpenThread={bridge ? openThreadId : undefined}
            onOpenNeed={bridge ? openNeed : undefined}
            chatMenu={chatMenu}
            onSearch={() => setPaletteOpen(true)}
            searchOpen={paletteOpen}
            onNewChat={bridge ? nav.newChat : undefined}
            botActions={
              liveBots
                ? {
                    onAdd: () => team.editBot(null),
                    onEdit: editBot,
                    onChat: chatBot,
                    status: team.status.bot,
                    open: team.botEditor ? (team.botEditor.bot?.id ?? 'new') : null,
                  }
                : undefined
            }
            roomActions={
              liveRooms && liveBots
                ? {
                    onAdd: () => team.editRoom(null),
                    onEdit: withId(liveRooms, (room) => team.editRoom(room)),
                    onChat: chatRoom,
                    status: team.status.room,
                    open: team.roomEditor ? (team.roomEditor.room?.id ?? 'new') : null,
                  }
                : undefined
            }
            places={places}
            current={atHome ? 'home' : view}
            plan={plan}
            onOpenUsage={bridge ? () => nav.show('usage') : undefined}
            mode={mode}
            onStopAll={running ? onStopAll : undefined}
            drawerOpen={drawerOpen}
            onCloseDrawer={() => setDrawerOpen(false)}
          >
            <ThreadList
              bridge={bridge}
              // Marked once: under Needs you while it is there.
              selectedId={view === 'chat' && !needs.some((n) => n.threadId === chat.threadId) ? chat.threadId : null}
              reloadKey={reloadKey}
              onLoaded={setThreads}
              onSelect={bridge ? (thread) => nav.openThread(thread, false) : undefined}
              menu={chatMenu}
            />
          </Sidebar>

          {/* The title bar belongs to the chat for what the chat asks (Esc denies), not for stopping its run. */}
          <main className="content" data-view={view} inert={drawerOpen || panelCovers} {...(view === 'chat' ? approvalScope : {})}>
            <TitleBar
              hosts={titleHosts}
              chatShown={view === 'chat'}
              onOpenMenu={mode === 'drawer' ? () => setDrawerOpen(true) : undefined}
              menuOpen={drawerOpen}
              running={running}
              onStopAll={onStopAll}
            />
            {/* Esc cancels a run only while the thread is on screen; on a screen over it, Esc goes back. */}
            <div className="content-body" {...(view === 'chat' ? threadScope : {})}>
              {bridge && view !== 'chat' && (
                <Screens
                  view={view}
                  bridge={bridge}
                  onClose={nav.back}
                  today={today}
                  threads={threads}
                  team={team}
                  bots={bots}
                  trophies={trophies}
                  onShowBrief={nav.showBrief}
                  onOpenSkills={openSkills}
                  settings={settings}
                  onStarted={openStarted}
                  boardTarget={boardTarget}
                  libraryFile={libraryFile}
                  onOpenThread={openThreadId}
                  onOpenBoard={openBoards}
                  onDraft={nav.startDraft}
                />
              )}
              {/* The chat stays under a screen, so a reply keeps streaming and a draft keeps its words. */}
              <div className="chat-layer" hidden={view !== 'chat'}>
                {bridge && <EngineGate bridge={bridge} />}
                {bridge ? (
                  <GodDoorContext value={god.open}>
                  <NeverRuleContext value={{ bridge, open: (ruleId) => openSettings('bots', { ruleId }) }}>
                  <ChatView
                    key={chat.view}
                    bridge={bridge}
                    threadId={chat.threadId}
                    // A chat started here has its title in the list as soon as main has named it.
                    title={chat.title ?? threads.find((x) => x.id === chat.threadId)?.title}
                    // Same view, no remount: the first prompt keeps streaming into it.
                    onThreadCreated={(threadId) => {
                      panelStore.carry(`new-${chat.view}`, threadId);
                      nav.threadCreated(threadId);
                      refreshList();
                    }}
                    onActivity={refreshList}
                    onNewChat={() => nav.open({ threadId: null })}
                    onRunSnapshot={runPanel.set}
                    activity={<RunPanel store={runPanel} onStop={onCancelRun} onOpenLogbook={() => nav.show('logbook')} />}
                    bot={chat.threadId ? undefined : chat.bot}
                    avatar={chatAvatar}
                    room={openRoom}
                    speakers={speakers}
                    initialDraft={chat.draft}
                    codeRequest={codeRequest}
                    changesRequest={changesRequest}
                    onOpenConnections={() => nav.show('connections')}
                    skillsAsked={skillsAsked}
                    onSkillsClosed={() => setSkillsAsked(false)}
                    onOpenHelp={() => setShortcutsOpen(true)}
                    onOpenThread={openThreadId}
                    jumpTo={jump}
                    thread={threads.find((x) => x.id === chat.threadId)}
                    versions={CHAT_READY ? versionsOf(threads, chat.threadId) : undefined}
                    onChanged={refreshList}
                    onDeleted={chatsGone}
                    onOpenBoard={BOARDS_READY ? openBoards : undefined}
                    onFullView={LIBRARY_READY ? openLibrary : undefined}
                    onBotLimit={sky.atLimit}
                    maker={chatMaker}
                    liveRun={chatRun}
                    onSignIn={() => openSettings('accounts')}
                    onStop={onCancelRun}
                    home={
                      atHome
                        ? {
                            title: t('galaxyHomeTitle'),
                            body: (
                              <GalaxyHome
                                bots={bots}
                                rooms={rooms}
                                threads={threads}
                                handoffs={sky.handoffs}
                                runs={sky.runs}
                                {...(trophies.state ? { look: trophies.state.equipped } : {})}
                                spend={spend}
                                onOpenMemory={openMemory}
                                memoryOpen={memoryOpen}
                                onOpenBot={openBot}
                                onOpenThread={nav.openThread}
                                onChatBot={chatBot}
                                onEditBot={editBot}
                                onChatRoom={chatRoom}
                                onAddBot={liveBots ? () => team.editBot(null) : undefined}
                              />
                            ),
                            below: (
                              <div className="home-foot">
                                <HomeLists
                                  bots={bots}
                                  rooms={rooms}
                                  threads={threads}
                                  needs={needs}
                                  routines={liveRoutines}
                                  routinesFailed={team.routinesFailed}
                                  onOpenNeed={openNeed}
                                  onOpenRoutine={team.editRoutine}
                                  onNewRoutine={() => team.editRoutine(null)}
                                  onAllRoutines={() => nav.show('routines')}
                                  onRetryRoutines={team.reloadRoutines}
                                />
                                <BriefCard bridge={bridge} onPlan={nav.startDraft} reveal={nav.briefReveal} onRevealed={nav.briefShown} />
                              </div>
                            ),
                          }
                        : undefined
                    }
                  />
                  </NeverRuleContext>
                  </GodDoorContext>
                ) : (
                  <NoApp />
                )}
              </div>
            </div>
          </main>

          <WorkPanel layout={layout} hue={chatHue} away={drawerOpen} onStopAll={running ? onStopAll : undefined} />

          {paletteOpen && (
            <CommandPalette
              onClose={() => setPaletteOpen(false)}
              chats={
                CHAT_READY && bridge
                  ? {
                      bridge,
                      open: (hit) => {
                        const roomId = threads.find((x) => x.id === hit.threadId)?.roomId;
                        nav.open({ threadId: hit.threadId, title: hit.title, ...(hit.messageId !== null && { messageId: hit.messageId }), ...(roomId && { roomId }) });
                      },
                    }
                  : undefined
              }
              commands={appCommands({
                threads: bridge ? own : [],
                canChat: bridge !== null,
                newChat: nav.newChat,
                focusComposer,
                openThread: nav.openThread,
                stopAll: onStopAll,
                ...(chatRun && { stopRun: () => onCancelRun(chatRun.threadId) }),
                openShortcuts: () => setShortcutsOpen(true),
                ...(bridge && {
                  openGalaxy: nav.openGalaxy,
                  openMemory: () => setMemoryOpen(true),
                  openUsage: () => nav.show('usage'),
                  openLogbook: () => nav.show('logbook'),
                  openConnections: () => nav.show('connections'),
                  openSettings,
                  ...(BOARDS_READY && { boards: { open: () => openBoards(), newBoard: () => openBoards('new') } }),
                  // The Library has the documents in it.
                  ...(LIBRARY_READY ? { openLibrary: () => openLibrary() } : { openDocuments: () => openLibrary() }),
                  openMeetings: () => nav.show('meetings'),
                  openTrophies: () => nav.show('trophies'),
                  openSkills,
                  showWelcome: onboarding.reopen,
                }),
                ...(god.open && { openGodMode: god.open }),
                ...(bridge && view === 'chat' && chat.threadId && !openRoom && { openCode: () => setCodeRequest((n) => n + 1) }),
                ...(liveBots && {
                  openTeam: () => nav.show('team'),
                  bots: { list: liveBots, newBot: () => team.editBot(null), edit: team.editBot, chat: team.chatWithBot },
                }),
                ...(liveRooms && liveBots && { rooms: { list: liveRooms, newRoom: () => team.editRoom(null), edit: team.editRoom, chat: team.chatInRoom } }),
                ...(liveRoutines && { routines: { list: liveRoutines, open: () => nav.show('routines'), newRoutine: () => team.editRoutine(null), edit: team.editRoutine } }),
              })}
            />
          )}

          {god.form}

          {shortcutsOpen && <ShortcutsSheet onClose={() => setShortcutsOpen(false)} />}

          {bridge && onboarding.open && (
            <Onboarding
              bridge={bridge}
              step={onboarding.open}
              onStep={onboarding.go}
              onSkip={onboarding.finish}
              onFinish={(starter) => {
                onboarding.finish();
                nav.startDraft(starter);
              }}
              bots={liveBots}
              onRename={team.editBot}
              {...(openMemory ? { onOpenMemory: openMemory } : {})}
              covered={memoryOpen || team.botEditor !== null}
            />
          )}

          {bridge && memoryOpen && (
            <MemoryPanel
              bridge={bridge}
              onClose={() => setMemoryOpen(false)}
              onRecord={() => setMemoryOpen(false)}
              onOpenSkills={() => {
                setMemoryOpen(false);
                openSkills();
              }}
              onTry={(draft) => {
                setMemoryOpen(false);
                nav.startDraft(draft);
              }}
              onRoutine={(start) => {
                setMemoryOpen(false);
                team.editRoutine(null, start);
              }}
            />
          )}

          {bridge && (
            <TeamEditors
              bridge={bridge}
              team={team}
              onOpenSkills={openSkills}
              onRan={() => {
                team.reloadRoutines();
                refreshList();
              }}
            />
          )}

          {bridge && (
            <NoticeTray>
              {god.notice}
              {CHAT_READY && <PutAwayNotices bridge={bridge} threads={threads} onBack={refreshList} />}
              <JobNotices bridge={bridge} openThreadId={view === 'chat' ? chat.threadId : null} onOpen={(job) => openJobThread(nav, threads, job, refreshList)} />
              <RoutineNotices
                bridge={bridge}
                onOpen={openFired}
                quiet={(routineId) => (liveRoutines ?? []).some((r) => r.id === routineId && !r.notify)}
                onFired={() => {
                  team.reloadRoutines();
                  refreshList();
                }}
              />
              <UpdateNotice bridge={bridge} />
              <TrophyUnlock trophies={trophies} paused={view === 'trophies'} onOpen={() => nav.show('trophies')} />
              <OfferNotices bridge={bridge} onTake={nav.startDraft} />
            </NoticeTray>
          )}
        </div>
      </TitleBarContext>
    </WorkPanelContext>
  );
}

/** No app bridge, no bots: they live in main. Says where to add them instead. */
function NoApp() {
  const t = useT();
  return (
    <section className="card empty" aria-labelledby="empty-title">
      <Planet color="sky" size={96} />
      <h2 id="empty-title" className="title">
        {t('noBotsYet')}
      </h2>
      <p className="sand">{t('noBotsHint')}</p>
      <button type="button" className="btn btn-primary" aria-disabled="true" aria-describedby="add-bot-app">
        {t('addFirstBot')}
      </button>
      <p id="add-bot-app" className="muted small">
        {t('botsNeedApp')}
      </p>
    </section>
  );
}
