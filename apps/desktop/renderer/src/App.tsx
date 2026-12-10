import { ar } from './strings';
import { Suhail } from './Suhail';
import { useTheme } from './theme';

export function App() {
  const [theme, toggleTheme] = useTheme();

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <Suhail size={30} />
          <h1 className="brand-name">
            {ar.appName}
            <span className="wordmark" lang="en" dir="ltr">
              {ar.wordmark}
            </span>
          </h1>
        </div>
        <button
          type="button"
          className="btn btn-ghost"
          aria-pressed={theme === 'light'}
          onClick={toggleTheme}
        >
          {ar.lightMode}
        </button>
      </header>

      <aside className="sidebar">
        <nav aria-label={ar.botsNav} className="card">
          <h2 className="section-title">{ar.botsNav}</h2>
          <p className="muted">{ar.noBotsYet}</p>
        </nav>
        <div role="group" aria-label={ar.messagesToday} className="card kpi">
          <span className="kpi-label">{ar.messagesToday}</span>
          <span className="num-pixel">0</span>
        </div>
      </aside>

      <main className="content">
        <section className="card empty" aria-labelledby="empty-title">
          <Suhail size={60} />
          <h2 id="empty-title" className="title">
            {ar.noBotsYet}
          </h2>
          <p className="sand">{ar.noBotsHint}</p>
          <button
            type="button"
            className="btn btn-primary"
            aria-disabled="true"
            aria-describedby="add-bot-soon"
          >
            {ar.addFirstBot}
          </button>
          <p id="add-bot-soon" className="muted small">
            {ar.addBotSoon}
          </p>
          <p className="muted small">{ar.suhailGreeting}</p>
        </section>
      </main>
    </div>
  );
}
