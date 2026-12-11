import { useState } from 'react';
import { useT } from './i18n';
import { Starfield, Suhail } from './sprites';
import { useTheme } from './theme';
import type { MajarraBridge } from './bridge';
import { EMPTY_GALAXY, type GalaxyView } from './galaxy/model';
import { GalaxyRail } from './shell/GalaxyRail';
import { Topbar } from './shell/Topbar';
import { useShellLayout } from './shell/useShellLayout';
import { ThreadList } from './ThreadList';
import { ChatView } from './chat/ChatView';
import { EngineGate } from './engines/EngineGate';

interface OpenChat {
  /** Bumped when the person opens another thread or a new chat, so the view starts fresh. */
  view: number;
  threadId: string | null;
  title?: string;
}

interface AppProps {
  /** window.majarra inside Electron; null on a plain Vite page. */
  bridge?: MajarraBridge | null;
  /** Bots, rooms and today's usage. Empty until the Phase 2 backend; the dev page passes SAMPLE_GALAXY. */
  galaxy?: GalaxyView;
  /** Kill switch from the header button and Ctrl+Shift+. */
  onStopAll?: () => void;
}

// TODO(P1-B7): wire to the stop-all IPC once main has it. Until then the button is there and
// reachable, and does nothing rather than claim a stop that did not happen.
const stopAllNotWired = () => undefined;

export function App({ bridge = null, galaxy = EMPTY_GALAXY, onStopAll = stopAllNotWired }: AppProps) {
  const t = useT();
  const [theme, toggleTheme] = useTheme();
  const layout = useShellLayout();
  const [chat, setChat] = useState<OpenChat>({ view: 0, threadId: null });
  const [reloadKey, setReloadKey] = useState(0);
  const refreshList = () => setReloadKey((n) => n + 1);

  return (
    <div className={`shell shell--${layout}`}>
      <div className="sky" aria-hidden="true">
        <Starfield scale={4} />
      </div>

      <Topbar today={galaxy.today} theme={theme} onToggleTheme={toggleTheme} onStopAll={onStopAll} />

      <GalaxyRail bots={galaxy.bots} rooms={galaxy.rooms}>
        <ThreadList
          bridge={bridge}
          selectedId={chat.threadId}
          reloadKey={reloadKey}
          onSelect={
            bridge
              ? (thread) => setChat((c) => ({ view: c.view + 1, threadId: thread.id, title: thread.title }))
              : undefined
          }
        />
      </GalaxyRail>

      <main className="content">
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
    </div>
  );
}
