import { useContext, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import type { ShellLayout } from './useShellLayout';
import { StopAll } from './StopAll';
import { useWindowWidth } from './useWindowWidth';
import { panelRoom, useThisWorkPanel, WORK_PANEL_MIN, WORK_TABS, WorkPanelContext, type WorkTab } from './workPanelStore';

/** How far one arrow key moves the panel's edge. */
const STEP = 24;

/** Gives the focus to the panel's switch in the title bar, once the panel is gone. */
export const focusPanelSwitch = () => document.querySelector<HTMLElement>('[data-panel-toggle]')?.focus();

interface WorkPanelProps {
  layout: ShellLayout;
  /** Gives the panel the colour of the chat's bot (useHue). */
  hue?: (el: HTMLElement | null) => void;
  /** Something modal is over it. */
  away?: boolean;
  /** Something runs: over the title bar the panel carries Stop all itself. */
  onStopAll?: (() => void) | undefined;
}

/**
 * The work panel: Plan, Browser, Files, Changes and Terminal of the chat on screen, as tabs. It is
 * always in the page and only moves out of sight, so nothing in it starts over. From 1100 px it
 * stands beside the chat, under that it takes the sidebar's place, and under 760 px it covers the
 * screen: there Esc closes it and it takes the focus.
 */
export function WorkPanel({ layout, hue, away = false, onStopAll }: WorkPanelProps) {
  const t = useT();
  const id = useId();
  const panel = useThisWorkPanel();
  const place = useContext(WorkPanelContext);
  const root = useRef<HTMLElement>(null);
  const tabRefs = useRef(new Map<WorkTab, HTMLButtonElement>());
  const open = panel?.open ?? false;
  const covers = open && layout === 'narrow';

  useEffect(() => {
    if (covers && !root.current?.contains(document.activeElement)) root.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  }, [covers]);

  // The person's width, less where the chat would have no room to read.
  const room = panelRoom(layout, useWindowWidth());
  const width = panel ? Math.min(panel.width, room) : undefined;
  useLayoutEffect(() => {
    root.current?.closest<HTMLElement>('.shell')?.style.setProperty('--work-w', `${width}px`);
  }, [width]);

  if (!panel || !place || width === undefined) return null;
  const { tabs, tab } = panel;

  const close = () => {
    panel.close();
    // After the shell let the title bar be reached again.
    queueMicrotask(focusPanelSwitch);
  };

  const onTabKey = (e: KeyboardEvent) => {
    const at = tabs.findIndex((x) => x.id === tab);
    const to =
      e.key === 'ArrowRight' ? (at + 1) % tabs.length
      : e.key === 'ArrowLeft' ? (at - 1 + tabs.length) % tabs.length
      : e.key === 'Home' ? 0
      : e.key === 'End' ? tabs.length - 1
      : -1;
    const next = tabs[to];
    if (!next) return;
    e.preventDefault();
    panel.show(next.id);
    tabRefs.current.get(next.id)?.focus();
  };

  return (
    <aside
      ref={(el) => {
        root.current = el;
        hue?.(el);
      }}
      className="work-panel"
      aria-label={t('workPanel')}
      data-open={open}
      inert={!open || away}
      onKeyDown={(e) => {
        if (!covers || e.key !== 'Escape' || e.defaultPrevented) return;
        e.preventDefault();
        close();
      }}
    >
      {layout !== 'narrow' && <Edge width={width} room={room} onWidth={panel.setWidth} />}
      <div className="work-panel-in">
        <div className="work-panel-head">
          <div className="tabs" role="tablist" aria-label={t('workPanel')} onKeyDown={onTabKey}>
            {tabs.map((x) => (
              <button
                key={x.id}
                ref={(el) => {
                  if (el) tabRefs.current.set(x.id, el);
                  else tabRefs.current.delete(x.id);
                }}
                type="button"
                role="tab"
                id={`${id}-${x.id}`}
                aria-controls={`${id}-${x.id}-panel`}
                aria-selected={x.id === tab}
                tabIndex={x.id === tab ? 0 : -1}
                onClick={() => panel.show(x.id)}
              >
                {t(x.name)}
              </button>
            ))}
          </div>
          {covers && onStopAll && <StopAll icon onStopAll={onStopAll} />}
          <button type="button" className="btn btn-icon" aria-label={t('workPanelClose')} title={t('workPanelClose')} onClick={close}>
            <LineIcon name="close" />
          </button>
        </div>
        {WORK_TABS.map((x) => (
          <div
            key={x.id}
            ref={(el) => {
              const host = place.store.host(x.id);
              if (el && host.parentElement !== el) el.append(host);
            }}
            className="work-panel-body"
            role="tabpanel"
            id={`${id}-${x.id}-panel`}
            aria-labelledby={`${id}-${x.id}`}
            data-tab={x.id}
            hidden={x.id !== tab}
          />
        ))}
      </div>
    </aside>
  );
}

/**
 * The panel's edge: drag it, or move it with the arrow keys. `width` is what is on screen and `room`
 * the most this window has; a wider choice made on a larger window stays until the edge really moves.
 */
function Edge({ width, room, onWidth }: { width: number; room: number; onWidth: (px: number) => void }) {
  const t = useT();
  const drag = useRef<{ from: number } | null>(null);
  const shell = (el: HTMLElement) => el.closest<HTMLElement>('.shell');

  const onKeyDown = (e: KeyboardEvent) => {
    const to =
      e.key === 'ArrowLeft' ? width + STEP
      : e.key === 'ArrowRight' ? width - STEP
      : e.key === 'Home' ? WORK_PANEL_MIN
      : e.key === 'End' ? room
      : null;
    if (to === null) return;
    e.preventDefault();
    moveTo(to);
  };
  const fit = (px: number) => Math.min(room, Math.max(WORK_PANEL_MIN, px));
  const moveTo = (px: number) => {
    if (fit(px) !== width) onWidth(fit(px));
  };
  const widthAt = (e: PointerEvent) => fit(width + (drag.current?.from ?? 0) - e.clientX);
  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.focus();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drag.current = { from: e.clientX };
    shell(e.currentTarget)?.setAttribute('data-resizing', '');
  };
  // While it moves only the style follows, so the chat is not rendered again for every pixel.
  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    if (drag.current) shell(e.currentTarget)?.style.setProperty('--work-w', `${widthAt(e)}px`);
  };
  const end = (e: PointerEvent<HTMLElement>, keep: boolean) => {
    if (!drag.current) return;
    const to = keep ? widthAt(e) : width;
    drag.current = null;
    const el = shell(e.currentTarget);
    el?.removeAttribute('data-resizing');
    el?.style.setProperty('--work-w', `${to}px`);
    moveTo(to);
  };

  return (
    <div
      className="work-panel-edge"
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={t('workPanelResize')}
      aria-valuemin={WORK_PANEL_MIN}
      aria-valuemax={room}
      aria-valuenow={width}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => end(e, true)}
      onPointerCancel={(e) => end(e, false)}
    />
  );
}

interface WorkPanelSlotProps {
  tab: WorkTab;
  /** What it holds waits for the person: the panel's switch says so while the panel is shut. */
  needsYou?: boolean;
  /** Put its content on screen only once its tab was opened (it loads something of its own). */
  lazy?: boolean;
  children: ReactNode;
}

/**
 * Shows part of a chat in a tab of the work panel, while it stays part of the chat: same state, same
 * place in React, whatever the panel does. The tab exists as long as the slot does. In a chat with no
 * panel around it, the content shows in place.
 */
export function WorkPanelSlot({ tab, needsYou = false, lazy = false, children }: WorkPanelSlotProps) {
  const store = useContext(WorkPanelContext)?.store;
  const panel = useThisWorkPanel();
  const [seen, setSeen] = useState(!lazy);
  if (!seen && panel?.open && panel.tab === tab) setSeen(true);
  useLayoutEffect(() => store?.fill(tab, needsYou), [store, tab, needsYou]);
  if (!store) return children;
  return seen ? createPortal(children, store.host(tab)) : null;
}
