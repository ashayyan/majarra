import { useT } from '../i18n';
import { LanguageSwitch } from '../LanguageSwitch';
import { Moon, Orbit, SaduBand, Suhail, SunGlyph } from '../sprites';
import type { Theme } from '../theme';
import type { TodayUsage } from '../galaxy/model';
import { SHORTCUTS } from '../keymap/keymap';
import { Keys } from '../palette/CommandPalette';
import { TodayKpi } from './TodayKpi';

interface TopbarProps {
  today: TodayUsage;
  theme: Theme;
  onToggleTheme: () => void;
  onStopAll: () => void;
  paletteOpen: boolean;
  onOpenPalette: () => void;
  /** Opens the usage screen from the Today tile (P1-F3); without it the tile is not a control. */
  onOpenUsage?: () => void;
  usageOpen?: boolean;
}

/**
 * Header (UX.md §2): logo mark and wordmark, today's usage, then the controls. The theme toggle
 * is the first keyboard stop, after the Today tile's usage button when the app has a bridge
 * (P1-F3); Stop all closes the row, where the eye ends.
 */
export function Topbar({
  today,
  theme,
  onToggleTheme,
  onStopAll,
  paletteOpen,
  onOpenPalette,
  onOpenUsage,
  usageOpen = false,
}: TopbarProps) {
  return (
    <header className="topbar">
      <BrandMark />
      <TodayKpi today={today} {...(onOpenUsage ? { onOpen: onOpenUsage } : {})} open={usageOpen} />
      <div className="topbar-actions">
        <div className="topbar-settings">
          <ThemeToggle theme={theme} onToggle={onToggleTheme} />
          <LanguageSwitch />
        </div>
        <PaletteButton open={paletteOpen} onOpen={onOpenPalette} />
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

/** Opens the command palette (UX-5). Ctrl+K does the same from anywhere (keymap). */
function PaletteButton({ open, onOpen }: { open: boolean; onOpen: () => void }) {
  const t = useT();
  return (
    <button
      type="button"
      className="btn btn-ghost btn-palette"
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-keyshortcuts={SHORTCUTS.palette.aria}
      onClick={onOpen}
    >
      <span className="btn-palette-label">{t('paletteOpen')}</span>
      <Keys keys={SHORTCUTS.palette.keys} />
    </button>
  );
}

/** Kill switch (UX.md §1.5): one click, or Ctrl+Shift+. from anywhere in the window (keymap). */
function StopAllButton({ onStopAll }: { onStopAll: () => void }) {
  const t = useT();
  return (
    <button
      type="button"
      className="btn btn-stop"
      aria-keyshortcuts={SHORTCUTS.stopAll.aria}
      title={SHORTCUTS.stopAll.keys.join('+')}
      onClick={() => onStopAll()}
    >
      <span className="stop-glyph" aria-hidden="true" />
      {t('stopAll')}
    </button>
  );
}
