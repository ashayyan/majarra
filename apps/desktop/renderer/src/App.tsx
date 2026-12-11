import { useEffect, useState } from 'react';
import { useLocale, useSetLocale, useT } from './i18n';
import { Starfield, Suhail } from './sprites';
import { useTheme } from './theme';
import type { MajarraBridge, ThreadSummary } from './bridge';
import { EMPTY_GALAXY, type GalaxyView } from './galaxy/model';
import { GalaxyRail } from './shell/GalaxyRail';
import { Topbar } from './shell/Topbar';
import { useShellLayout } from './shell/useShellLayout';
import { ThreadList } from './ThreadList';
import { ChatView } from './chat/ChatView';
import { EngineGate } from './engines/EngineGate';
import type { KeyAction } from './keymap/keymap';
import { focusComposer, threadScope, useKeymap } from './keymap/useKeymap';
import { CommandPalette } from './palette/CommandPalette';
import { appCommands } from './palette/appCommands';

interface OpenChat {
  /** Bumped when the person opens another thread or a new chat, so the view starts fresh. */
  view: number;
  threadId: string | null;
  title?: string;
  /** Opened from the keyboard or the palette: put the cursor in its composer once it shows. */
  focusComposer?: boolean;
}

interface AppProps {
  /** window.majarra inside Electron; null on a plain Vite page. */
  bridge?: MajarraBridge | null;
  /** Bots, rooms and today's usage. Empty until the Phase 2 backend; the dev page passes SAMPLE_GALAXY. */
  galaxy?: GalaxyView;
  /** Kill switch from the header button and Ctrl+Shift+. */
  onStopAll?: () => void;
  /** Esc in the thread: cancel the running turn of this thread (null: a new chat not yet sent). */
  onCancelRun?: (threadId: string | null) => void;
}

// TODO(P1-B7): wire to the stop-all IPC once main has it. Until then the button is there and
// reachable, and does nothing rather than claim a stop that did not happen.
const stopAllNotWired = () => undefined;
// TODO(UX-5 follow-up): main has no per-thread cancel channel yet (thread.cancel; the orchestrator
// has cancel(runId)). Until it lands Esc reaches this no-op rather than claim a stop that did not happen.
const cancelNotWired = () => undefined;

export function App({
  bridge = null,
  galaxy = EMPTY_GALAXY,
  onStopAll = stopAllNotWired,
  onCancelRun = cancelNotWired,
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

  // A thread opened or a chat started from the keyboard puts the cursor in the new composer,
  // once the chat view for it is on screen.
  useEffect(() => {
    if (chat.focusComposer) focusComposer();
  }, [chat.view, chat.focusComposer]);

  const openThread = (thread: ThreadSummary) =>
    setChat((c) => ({ view: c.view + 1, threadId: thread.id, title: thread.title, focusComposer: true }));
  const newChat = () => setChat((c) => ({ view: c.view + 1, threadId: null, focusComposer: true }));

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
    <div className={`shell shell--${layout}`}>
      <div className="sky" aria-hidden="true">
        <Starfield scale={4} />
      </div>

      <Topbar
        today={galaxy.today}
        theme={theme}
        onToggleTheme={toggleTheme}
        onStopAll={onStopAll}
        paletteOpen={paletteOpen}
        onOpenPalette={() => setPaletteOpen(true)}
      />

      <GalaxyRail bots={galaxy.bots} rooms={galaxy.rooms}>
        <ThreadList
          bridge={bridge}
          selectedId={chat.threadId}
          reloadKey={reloadKey}
          onLoaded={setThreads}
          onSelect={
            bridge
              ? (thread) => setChat((c) => ({ view: c.view + 1, threadId: thread.id, title: thread.title }))
              : undefined
          }
        />
      </GalaxyRail>

      <main className="content" {...threadScope}>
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
          />
        ) : (
          <section className="card empty" aria-labelledby="empty-title">
            <Suhail scale={4} />
            <h2 id="empty-title" className="title">
              {t('noBotsYet')}
            </h2>
            <p className="sand">{t('noBotsHint')}</p>
            <button
              type="button"
              className="btn btn-primary"
              aria-disabled="true"
              aria-describedby="add-bot-soon"
            >
              {t('addFirstBot')}
            </button>
            <p id="add-bot-soon" className="muted small">
              {t('addBotSoon')}
            </p>
            <p className="muted small">{t('suhailGreeting')}</p>
          </section>
        )}
      </main>

      {/* Run panel / Activity view lands with UX-4. The slot is reserved and empty until then. */}
      <div className="run-slot" data-slot="run-panel" />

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
          })}
        />
      )}
    </div>
  );
}
