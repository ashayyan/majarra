import { createContext, useContext, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { SHORTCUTS } from '../keymap/keymap';
import { useThisWorkPanel } from './workPanel';

/** Where the open chat puts its own part of the title bar. The same element for the app's life. */
export const TitleBarContext = createContext<HTMLElement | null>(null);

export function useTitleBarHost(): HTMLElement {
  return useState(() => {
    const el = document.createElement('div');
    el.className = 'title-bar-host';
    return el;
  })[0];
}

/**
 * What a chat shows in the title bar: its planet, title, bot and state. Without a title bar around
 * it (a chat on its own) it heads the chat.
 */
export function TitleBarSlot({ children }: { children: ReactNode }) {
  const host = useContext(TitleBarContext);
  if (!host) return <header className="chat-head">{children}</header>;
  return createPortal(<div className="chat-head">{children}</div>, host);
}

interface TitleBarProps {
  host: HTMLElement;
  /** The chat is on screen: its part shows. */
  chatShown: boolean;
  /** Opens the sidebar where it is a drawer. Left out while the sidebar is on screen. */
  onOpenMenu?: (() => void) | undefined;
  menuOpen: boolean;
  /** Something runs: only then is there something to stop. */
  running: boolean;
  onStopAll: () => void;
}

/** The top of the main surface: whose chat this is and how it goes, the work panel's switch, Stop all. */
export function TitleBar({ host, chatShown, onOpenMenu, menuOpen, running, onStopAll }: TitleBarProps) {
  const t = useT();
  return (
    <div className="title-bar">
      {onOpenMenu && (
        <button
          type="button"
          className="btn btn-icon"
          data-menu=""
          aria-label={t('railMenu')}
          title={t('railMenu')}
          aria-haspopup="dialog"
          aria-expanded={menuOpen}
          onClick={onOpenMenu}
        >
          <LineIcon name="menu" />
        </button>
      )}
      <div
        className="title-bar-chat"
        hidden={!chatShown}
        ref={(el) => {
          if (el && host.parentElement !== el) el.append(host);
        }}
      />
      <PanelSwitch />
      {running && (
        // Kill switch: one press, or Ctrl+Shift+. from anywhere, whether or not this shows.
        <button
          type="button"
          className="btn btn-quiet btn-stop"
          aria-keyshortcuts={SHORTCUTS.stopAll.aria}
          title={SHORTCUTS.stopAll.keys.join('+')}
          onClick={() => onStopAll()}
        >
          <span className="stop-glyph" aria-hidden="true" />
          <span className="btn-stop-words">{t('stopAll')}</span>
        </button>
      )}
    </div>
  );
}

/** Opens and closes the work panel; only there while the panel has something in it. */
function PanelSwitch() {
  const t = useT();
  const panel = useThisWorkPanel();
  if (!panel || panel.covered || panel.tabs.length === 0) return null;
  const asks = panel.needsYou && !panel.open;
  const name = t(asks ? 'workPanelNeedsYou' : 'workPanel');
  return (
    <button
      type="button"
      className="btn btn-icon panel-switch"
      data-panel-toggle=""
      data-needs-you={asks || undefined}
      aria-label={name}
      title={name}
      aria-pressed={panel.open}
      onClick={() => (panel.open ? panel.close() : panel.show(panel.tab))}
    >
      <LineIcon name="panel" />
    </button>
  );
}
