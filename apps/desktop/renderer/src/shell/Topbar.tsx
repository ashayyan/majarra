import { useEffect, useId, useRef } from 'react';
import { useT } from '../i18n';
import { LanguageSwitch } from '../LanguageSwitch';
import { Moon, Orbit, SaduBand, Suhail, SunGlyph } from '../sprites';
import type { Theme } from '../theme';
import type { TodayUsage } from '../galaxy/model';
import { TodayKpi } from './TodayKpi';

interface TopbarProps {
  today: TodayUsage;
  theme: Theme;
  onToggleTheme: () => void;
  onStopAll: () => void;
}

/**
 * Header (UX.md §2): logo mark and wordmark, today's usage, then the controls. The theme toggle
 * stays the first keyboard stop; Stop all closes the row, where the eye ends.
 */
export function Topbar({ today, theme, onToggleTheme, onStopAll }: TopbarProps) {
  return (
    <header className="topbar">
      <BrandMark />
      <TodayKpi today={today} />
      <div className="topbar-actions">
        <div className="topbar-settings">
          <ThemeToggle theme={theme} onToggle={onToggleTheme} />
          <LanguageSwitch />
        </div>
        <PaletteButton />
        <StopAllButton onStopAll={onStopAll} />
      </div>
      <SaduBand className="topbar-sadu" scale={2} />
    </header>
  );
}

function BrandMark() {
  const t = useT();
  return (
    <div className="brand">
      {/* The logo mark: Suhail as the sun, a dotted orbit, one sky moon. The one turning orbit on screen. */}
      <Orbit className="brand-mark" radius={12} scale={2} reach={8} startAngle={-30} center={<Suhail scale={2} />}>
        <Moon scale={2} />
      </Orbit>
      <h1 className="brand-name">
        <span className="brand-ar">{t('appName')}</span>
        <span className="wordmark" lang="en" dir="ltr">
          {t('wordmark')}
        </span>
      </h1>
    </div>
  );
}

function ThemeToggle({ theme, onToggle }: { theme: Theme; onToggle: () => void }) {
  const t = useT();
  return (
    <button
      type="button"
      className="btn btn-ghost btn-icon"
      aria-pressed={theme === 'light'}
      aria-label={t('lightMode')}
      title={t('lightMode')}
      onClick={onToggle}
    >
      <SunGlyph scale={2} />
    </button>
  );
}

/** Ctrl+K hint. The palette is UX-5: until then the button says so instead of doing nothing silently. */
function PaletteButton() {
  const t = useT();
  const soonId = useId();
  return (
    <>
      <button
        type="button"
        className="btn btn-ghost btn-palette"
        aria-disabled="true"
        aria-describedby={soonId}
        title={t('paletteSoon')}
      >
        <span className="palette-label">{t('paletteOpen')}</span>
        <span className="keys" dir="ltr" lang="en">
          {t('paletteShortcut')
            .split('+')
            .map((key) => (
              <kbd key={key}>{key}</kbd>
            ))}
        </span>
      </button>
      <span id={soonId} className="sr-only">
        {t('paletteSoon')}
      </span>
    </>
  );
}

const isStopAllKey = (e: KeyboardEvent) => e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.code === 'Period';

/** Kill switch (UX.md §1.5): one click or Ctrl+Shift+. from anywhere in the window. */
function StopAllButton({ onStopAll }: { onStopAll: () => void }) {
  const t = useT();
  const latest = useRef(onStopAll);
  useEffect(() => {
    latest.current = onStopAll;
  }, [onStopAll]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isStopAllKey(e)) return;
      e.preventDefault();
      latest.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <button
      type="button"
      className="btn btn-stop"
      aria-keyshortcuts="Control+Shift+Period"
      title={t('stopAllShortcut')}
      onClick={() => onStopAll()}
    >
      <span className="stop-glyph" aria-hidden="true" />
      {t('stopAll')}
    </button>
  );
}
