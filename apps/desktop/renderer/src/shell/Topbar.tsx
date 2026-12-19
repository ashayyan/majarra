import { useT } from '../i18n';
import type { TodayUsage } from '../galaxy/model';
import { SHORTCUTS } from '../keymap/keymap';
import { Keys } from '../palette/CommandPalette';
import { TodayKpi } from './TodayKpi';
import { JeemMark } from '../icons/JeemMark';
import { LineIcon } from '../icons/LineIcon';
import { getBridge } from '../bridge';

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
 * Theme and language live in Settings and the palette. Stop all closes the row, where the eye ends.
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
      {/* The mark: the jeem's bowl curling around a hot ember, paired with the wordmark. */}
      <JeemMark className="brand-mark" size={32} />
      <h1 className="brand-name">
        {/* The paired mark is always Arabic مجرة + Latin Majarra, in both locales. */}
        <span className="brand-ar" lang="ar" dir="rtl">
          {t('brandArabic')}
        </span>
        <span className="wordmark" lang="en" dir="ltr">
          {t('wordmark')}
        </span>
      </h1>
      {/* Mock-mode browser fixtures are sample data, not a real ledger — say so next to the brand. */}
      {import.meta.env.DEV && !getBridge() && <span className="brand-sample">{t('sampleData')}</span>}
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
      <LineIcon name="menu" />
    </button>
  );
}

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
      {/* Below wide the label is read only by screen readers, so the icon keeps the chip from looking empty. */}
      <LineIcon name="search" className="btn-palette-icon" />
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
      <span className="btn-stop-label">{t('stopAll')}</span>
    </button>
  );
}
