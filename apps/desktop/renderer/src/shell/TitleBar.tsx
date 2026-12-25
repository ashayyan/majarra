import { createContext, useContext, useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { StopAll } from './StopAll';
import { useThisWorkPanel } from './workPanelStore';

/** Where the open chat puts its parts of the title bar. The same elements for the app's life. */
export interface TitleBarHosts {
  /** Whose chat it is and how it stands, at the start. */
  words: HTMLElement;
  /** What can be done with it, at the end. */
  actions: HTMLElement;
}
export const TitleBarContext = createContext<TitleBarHosts | null>(null);

function host(): HTMLElement {
  const el = document.createElement('div');
  el.className = 'title-bar-host';
  return el;
}
export function useTitleBarHosts(): TitleBarHosts {
  return useState(() => ({ words: host(), actions: host() }))[0];
}
/** Puts a host where the title bar has its place. */
const hold = (host: HTMLElement) => (el: HTMLElement | null) => {
  if (el && host.parentElement !== el) el.append(host);
};

/**
 * What a chat shows in the title bar: its planet, title, bot and state. Without a title bar around
 * it (a chat on its own) it heads the chat.
 */
export function TitleBarSlot({ children, actions }: { children?: ReactNode; actions?: ReactNode }) {
  const hosts = useContext(TitleBarContext);
  const does = actions && <div className="chat-head-actions">{actions}</div>;
  if (!hosts) {
    return (
      <header className="chat-head">
        {children}
        {does}
      </header>
    );
  }
  return (
    <>
      {children && createPortal(<div className="chat-head">{children}</div>, hosts.words)}
      {does && createPortal(does, hosts.actions)}
    </>
  );
}

interface TitleBarProps {
  hosts: TitleBarHosts;
  /** The chat is on screen: its parts show. */
  chatShown: boolean;
  /** Opens the sidebar where it is a drawer. Left out while the sidebar is on screen. */
  onOpenMenu?: (() => void) | undefined;
  menuOpen: boolean;
  /** Something runs: only then is there something to stop. */
  running: boolean;
  onStopAll: () => void;
}

/**
 * The top of the main surface: whose chat this is and how it goes, then Stop all while something
 * runs, then the chat's own buttons and the work panel's switch. Stop all comes and goes on the inner
 * side of those, so nothing a person is about to press moves away from under the pointer.
 */
export function TitleBar({ hosts, chatShown, onOpenMenu, menuOpen, running, onStopAll }: TitleBarProps) {
  const t = useT();
  return (
    <div className="title-bar">
      {/* The name heads the page from the sidebar; where that is a shut drawer it is still the page's first heading. */}
      {onOpenMenu && <h1 className="sr-only">{t('wordmark')}</h1>}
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
      <div className="title-bar-chat" hidden={!chatShown} ref={hold(hosts.words)} />
      {running && <StopAll onStopAll={onStopAll} />}
      <div className="title-bar-actions" hidden={!chatShown} ref={hold(hosts.actions)} />
      <PanelSwitch />
    </div>
  );
}

/** Opens and closes the work panel; only there while the panel has something in it. Esc on it closes the panel. */
function PanelSwitch() {
  const t = useT();
  const panel = useThisWorkPanel();
  const root = useRef<HTMLButtonElement>(null);
  // Heard on the window, so a question that waits in the chat has Esc first (approval/ApprovalCard.tsx).
  const onEsc = useEffectEvent((e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented || !panel?.open || e.target !== root.current) return;
    e.preventDefault();
    panel.close();
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => onEsc(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  if (!panel || panel.covered || panel.tabs.length === 0) return null;
  const asks = panel.needsYou && !panel.open;
  const name = t(asks ? 'workPanelNeedsYou' : 'workPanel');
  return (
    <button
      ref={root}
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
