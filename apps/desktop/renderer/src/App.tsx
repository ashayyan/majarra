import { useT } from './i18n';
import { Suhail } from './Suhail';
import { useTheme } from './theme';
import type { MajarraBridge } from './bridge';
import { KpiNumber } from './KpiNumber';
import { ThreadList } from './ThreadList';

/** bridge: window.majarra inside Electron; null on a plain Vite page. */
export function App({ bridge = null }: { bridge?: MajarraBridge | null }) {
  const t = useT();
  const [theme, toggleTheme] = useTheme();

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <Suhail size={30} />
          <h1 className="brand-name">
            {t('appName')}
            <span className="wordmark" lang="en" dir="ltr">
              {t('wordmark')}
            </span>
          </h1>
        </div>
        <button
          type="button"
          className="btn btn-ghost"
          aria-pressed={theme === 'light'}
          onClick={toggleTheme}
        >
          {t('lightMode')}
        </button>
      </header>

      <aside className="sidebar">
        <nav aria-label={t('botsNav')} className="card">
          <h2 className="section-title">{t('botsNav')}</h2>
          <p className="muted">{t('noBotsYet')}</p>
        </nav>
        <KpiNumber label={t('messagesToday')} value={0} />
        <ThreadList bridge={bridge} />
      </aside>

      <main className="content">
        <section className="card empty" aria-labelledby="empty-title">
          <Suhail size={60} />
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
      </main>
    </div>
  );
}
