import { useEffect, useRef, useState } from 'react';
import { useLocale, useSetLocale, useT } from './i18n';
import { Starfield, Suhail } from './sprites';
import { useTheme } from './theme';
import type { BotSummary, MajarraBridge, ThreadSummary } from './bridge';
import { EMPTY_GALAXY, fillTemplate, type BotView, type GalaxyView } from './galaxy/model';
import { GalaxyRail } from './shell/GalaxyRail';
import { Topbar } from './shell/Topbar';
import { useShellLayout } from './shell/useShellLayout';
import { useTodayUsage } from './shell/useTodayUsage';
import { ThreadList } from './ThreadList';
import { ChatView } from './chat/ChatView';
import { EngineGate } from './engines/EngineGate';
import type { KeyAction } from './keymap/keymap';
import { focusComposer, threadScope, useKeymap } from './keymap/useKeymap';
import { CommandPalette } from './palette/CommandPalette';
import { appCommands } from './palette/appCommands';
import { createRunPanelStore, RunPanel } from './runpanel/RunPanel';
import { MemoryPanel } from './memory/MemoryPanel';
import { UsageScreen } from './usage/UsageScreen';

/** What the main column shows: the conversation, or the usage screen over it (P1-F3). */
type MainView = 'chat' | 'usage';
import { BotEditor, type BotEditorDone } from './bots/BotEditor';
import { useBots } from './bots/useBots';

interface OpenChat {
  /** Bumped when the person opens another thread or a new chat, so the view starts fresh. */
  view: number;
  threadId: string | null;
  title?: string;
  /** Opened from the keyboard or the palette: put the cursor in its composer once it shows. */
  focusComposer?: boolean;
  /** P2-F2: a new chat with this bot; its first prompt creates the thread with the bot's id. */
  bot?: { id: string; name: string };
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
  const [chat, setChat] = useState<OpenChat>({ view: 0, threadId: null });
  const [reloadKey, setReloadKey] = useState(0);
  const refreshList = () => setReloadKey((n) => n + 1);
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
  const railBots: readonly BotView[] = liveBots
    ? liveBots.map((b) => ({
        id: b.id,
        name: b.name,
        color: b.avatar,
        state: galaxy.bots.find((g) => g.id === b.id)?.state ?? 'idle',
      }))
    : galaxy.bots;
  const openEditor = (bot: BotSummary | null) => {
    setBotStatus('');
    setEditor({ bot });
  };
  const chatWithBot = (bot: BotSummary) =>
    setChat((c) => ({ view: c.view + 1, threadId: null, bot: { id: bot.id, name: bot.name }, focusComposer: true }));
  const botDone = (done: BotEditorDone) => {
    botsState.reload();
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
      case 'gone':
        setBotStatus(t('botGone'));
        break;
    }
  };
  const findBot = (id: string) => liveBots?.find((b) => b.id === id);
  // After a delete the rail re-renders; if the New bot button focus went to was replaced (the
  // last bot left: the empty state's button takes its place), focus the new one.
  const refocusAdd = useRef(false);
  useEffect(() => {
    if (!refocusAdd.current) return;
    refocusAdd.current = false;
    if (document.activeElement === document.body) document.querySelector<HTMLElement>('[data-bot-add]')?.focus();
  }, [liveBots]);

  // P1-B5: today's ledger totals from main, live; the galaxy's numbers until main answers.
  const today = useTodayUsage(bridge, galaxy.today);
  // UX-4: the open thread's run, as ChatView derived it. One store for the app's life.
  const [runPanel] = useState(createRunPanelStore);
  // P1-F3: the usage screen covers the chat without unmounting it, so a reply keeps streaming.
  const [view, setView] = useState<MainView>('chat');
  const openUsage = bridge ? () => setView('usage') : undefined;
  // Back from the usage screen: the cursor goes to the message box once the chat shows again.
  const [usageClosed, setUsageClosed] = useState(0);
  const closeUsage = () => {
    setView('chat');
    setUsageClosed((n) => n + 1);
  };
  useEffect(() => {
    if (usageClosed > 0) focusComposer();
  }, [usageClosed]);

  // A thread opened or a chat started from the keyboard puts the cursor in the new composer,
  // once the chat view for it is on screen.
  useEffect(() => {
    if (chat.focusComposer) focusComposer();
  }, [chat.view, chat.focusComposer]);

  const openThread = (thread: ThreadSummary) => {
    setView('chat');
    setChat((c) => ({ view: c.view + 1, threadId: thread.id, title: thread.title, focusComposer: true }));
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
      case 'cancelRun':
        onCancelRun(chat.threadId);
        return true;
    }
  });

  return (
    <div className={`shell shell--${layout}`} data-view={view}>
      <div className="sky" aria-hidden="true">
        <Starfield scale={4} />
      </div>

      <Topbar
        today={today}
        theme={theme}
        onToggleTheme={toggleTheme}
        onStopAll={onStopAll}
        paletteOpen={paletteOpen}
        onOpenPalette={() => setPaletteOpen(true)}
        {...(openUsage ? { onOpenUsage: openUsage } : {})}
        usageOpen={view === 'usage'}
      />

      <GalaxyRail
        bots={railBots}
        rooms={galaxy.rooms}
        memoryOpen={memoryOpen}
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
                  setChat((c) => ({ view: c.view + 1, threadId: thread.id, title: thread.title }));
                }
              : undefined
          }
        />
      </GalaxyRail>

      {/* Esc cancels a run only while the thread is on screen; on the usage screen it goes back. */}
      <main className="content" data-view={view} {...(view === 'chat' ? threadScope : {})}>
        {bridge && view === 'usage' && <UsageScreen bridge={bridge} today={today} onClose={closeUsage} />}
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
        <RunPanel store={runPanel} layout={layout} onStop={onCancelRun} />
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
            ...(openMemory ? { openMemory } : {}),
            ...(openUsage ? { openUsage } : {}),
            ...(liveBots ? { bots: { list: liveBots, newBot: () => openEditor(null), edit: openEditor, chat: chatWithBot } } : {}),
          })}
        />
      )}

      {bridge && memoryOpen && <MemoryPanel bridge={bridge} onClose={() => setMemoryOpen(false)} />}

      {bridge && liveBots && editor && (
        <BotEditor
          bridge={bridge}
          bot={editor.bot}
          bots={liveBots}
          onDone={botDone}
          onClose={() => setEditor(null)}
          onNewChat={chatWithBot}
        />
      )}
    </div>
  );
}
