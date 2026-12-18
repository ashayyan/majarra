import { useT } from '../i18n';
import { MajarraMark } from '../sprites';
import type { TodayUsage } from '../galaxy/model';
import { SHORTCUTS } from '../keymap/keymap';
import { Keys } from '../palette/CommandPalette';
import { TodayKpi } from './TodayKpi';
import { PixelIcon } from '../sprites/Icons';

interface TopbarProps {
  today: TodayUsage;
  runningAgents?: number;
  waitingAgents?: number;
  onStopAll: () => void;
  paletteOpen: boolean;
  onOpenPalette: () => void;
  /** Opens the usage screen from the Today tile (P1-F3); without it the tile is not a control. */
  onOpenUsage?: () => void;
  usageOpen?: boolean;
  /** Below 720 px: opens the rail drawer (UX-9). */
  onOpenMenu?: (() => void) | undefined;
  menuOpen?: boolean;
}

/**
 * Title bar (DESIGN.md F3): the mark, today's cost, Commands and Stop all, one row at every width.
 * Theme and language live in Settings and the palette. Stop all closes the row, where the eye ends.
 */
export function Topbar({
  today,
  runningAgents = 0,
  waitingAgents = 0,
  onStopAll,
  paletteOpen,
  onOpenPalette,
  onOpenUsage,
  usageOpen = false,
  onOpenMenu,
  menuOpen = false,
}: TopbarProps) {
  return (
    <header className="topbar">
      {onOpenMenu && <MenuButton open={menuOpen} onOpen={onOpenMenu} />}
      <BrandMark />
      <TodayKpi
        today={today}
        runningAgents={runningAgents}
        waitingAgents={waitingAgents}
        {...(onOpenUsage ? { onOpen: onOpenUsage } : {})}
        open={usageOpen}
      />
      <div className="topbar-actions">
        <PaletteButton open={paletteOpen} onOpen={onOpenPalette} />
        <StopAllButton onStopAll={onStopAll} />
      </div>
    </header>
  );
}

function BrandMark() {
  const t = useT();
  return (
    <div className="brand">
      <MajarraMark size={32} className="brand-mark" animated />
      <h1 className="brand-name">
        <span className="brand-ar">{t('appName')}</span>
        <span className="wordmark" lang="en" dir="ltr">
          {t('wordmark')}
        </span>
      </h1>
    </div>
  );
}

/** Opens the command palette (UX-5). Ctrl+K does the same from anywhere (keymap). */
function MenuButton({ open, onOpen }: { open: boolean; onOpen: () => void }) {
  const t = useT();
  return (
    <button
      type="button"
      className="btn btn-ghost btn-menu"
      aria-label={t('railMenu')}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={onOpen}
    >
      <PixelIcon name="menu" scale={2} />
    </button>
  );
}

function PaletteButton({ open, onOpen }: { open: boolean; onOpen: () => void }) {
  const t = useT();
  return (
    <button
      type="button"
      className="btn btn-ghost btn-palette"
      title={t('paletteOpen')}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-keyshortcuts={SHORTCUTS.palette.aria}
      onClick={onOpen}
    >
      <span className="btn-palette-label">{t('paletteOpen')}</span>
      <span className="btn-palette-icon"><PixelIcon name="search" scale={2} /></span>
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
