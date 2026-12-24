import { useT } from '../i18n';
import { Moon, Orbit, Suhail } from '../sprites';
import type { TodayUsage } from '../galaxy/model';
import { SHORTCUTS } from '../keymap/keymap';
import { Keys } from '../palette/CommandPalette';
import { TodayKpi } from './TodayKpi';
import { LineIcon } from '../icons/LineIcon';

interface TopbarProps {
  today: TodayUsage;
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
 * Stop all closes the row, where the eye ends.
 */
export function Topbar({
  today,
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
      <TodayKpi today={today} {...(onOpenUsage ? { onOpen: onOpenUsage } : {})} open={usageOpen} />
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
      {/* The logo mark: Suhail as the sun, a dotted orbit, one sky moon. The one turning orbit on screen. */}
      <Orbit className="brand-mark" radius={10} scale={1} reach={6} startAngle={-30} center={<Suhail scale={1} />}>
        <Moon scale={1} />
      </Orbit>
      <h1 className="brand-name">
        <span className="wordmark">{t('wordmark')}</span>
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
      className="btn btn-menu"
      aria-label={t('railMenu')}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={onOpen}
    >
      <LineIcon name="menu" />
    </button>
  );
}

function PaletteButton({ open, onOpen }: { open: boolean; onOpen: () => void }) {
  const t = useT();
  return (
    <button
      type="button"
      className="btn btn-palette"
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-keyshortcuts={SHORTCUTS.palette.aria}
      onClick={onOpen}
    >
      <LineIcon name="search" />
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
