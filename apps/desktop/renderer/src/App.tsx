import { useState } from 'react';
import { useT } from './i18n';
import { Suhail } from './sprites';
import { useTheme } from './theme';
import type { MajarraBridge } from './bridge';
import { KpiNumber } from './KpiNumber';
import { LanguageSwitch } from './LanguageSwitch';
import { ThreadList } from './ThreadList';
import { ChatView } from './chat/ChatView';
import { EngineGate } from './engines/EngineGate';

interface OpenChat {
  /** Bumped when the person opens another thread or a new chat, so the view starts fresh. */
  view: number;
  threadId: string | null;
  title?: string;
}

/** bridge: window.majarra inside Electron; null on a plain Vite page. */
export function App({ bridge = null }: { bridge?: MajarraBridge | null }) {
  const t = useT();
  const [theme, toggleTheme] = useTheme();
  const [chat, setChat] = useState<OpenChat>({ view: 0, threadId: null });
  const [reloadKey, setReloadKey] = useState(0);
  const refreshList = () => setReloadKey((n) => n + 1);

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <Suhail scale={2} />
          <h1 className="brand-name">
            {t('appName')}
            <span className="wordmark" lang="en" dir="ltr">
              {t('wordmark')}
            </span>
          </h1>
        </div>
        <div className="topbar-actions">
          <button
            type="button"
            className="btn btn-ghost"
            aria-pressed={theme === 'light'}
            onClick={toggleTheme}
          >
            {t('lightMode')}
          </button>
          {/* After the theme toggle, so that stays the first stop from the keyboard. */}
          <LanguageSwitch />
        </div>
      </header>

      <aside className="sidebar">
        <nav aria-label={t('botsNav')} className="card">
          <h2 className="section-title">{t('botsNav')}</h2>
          <p className="muted">{t('noBotsYet')}</p>
        </nav>
        <KpiNumber label={t('messagesToday')} value={0} />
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
      </aside>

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
    </div>
  );
}
