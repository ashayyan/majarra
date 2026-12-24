import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';

interface GroupTabsProps<G extends string> {
  groups: readonly G[];
  names: Readonly<Record<G, MessageKey>>;
  /** The tab list's accessible name. */
  label: string;
  panels: Readonly<Record<G, ReactNode>>;
  /** The group shown, when the screen chooses it (a tile that opens another group); else kept here. */
  selected?: G;
  onSelect?: (group: G) => void;
  /** The group it opens on when it is kept here; the first of them without one. */
  first?: G | undefined;
  /**
   * The names stand in a list beside the panel, for a screen with many groups. Up and down walk it too.
   * Where there is no room beside the panel, one button names the open group and shows the list (settings.css).
   */
  side?: boolean;
}

/**
 * A screen split into groups, one shown at a time. The left and right arrows move between groups,
 * Home and End jump to the ends. Every group stays mounted, so a draft in one survives a visit to
 * another.
 */
export function GroupTabs<G extends string>({ groups, names, label, panels, selected, onSelect, first, side = false }: GroupTabsProps<G>) {
  const t = useT();
  const id = useId();
  const tabs = useRef(new Map<G, HTMLButtonElement>());
  const [own, setOwn] = useState<G | undefined>(first !== undefined && groups.includes(first) ? first : groups[0]);
  const group = selected ?? own;
  const setGroup = (next: G) => {
    setOwn(next);
    onSelect?.(next);
  };

  // --- The one button of a narrow window -------------------------------------------------------
  const menu = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    if (open && group !== undefined) tabs.current.get(group)?.focus();
    // Only when it opens: the arrows then walk the list themselves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const fold = () => {
    setOpen(false);
    menu.current?.focus();
  };

  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (group === undefined) return;
    if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      return fold();
    }
    const at = groups.indexOf(group);
    const count = groups.length;
    const to: Record<string, number> = {
      ArrowRight: (at + 1) % count,
      ArrowLeft: (at - 1 + count) % count,
      ...(side ? { ArrowDown: (at + 1) % count, ArrowUp: (at - 1 + count) % count } : {}),
      Home: 0,
      End: count - 1,
    };
    const index = to[e.key];
    const next = index === undefined ? undefined : groups[index];
    if (next === undefined) return;
    e.preventDefault();
    setGroup(next);
    tabs.current.get(next)?.focus();
  };

  const list = (
    <div
      id={`${id}-list`}
      role="tablist"
      aria-label={label}
      aria-orientation={side ? 'vertical' : undefined}
      className={side ? 'group-list' : 'group-tabs'}
      data-open={open || undefined}
      onKeyDown={onTabKey}
    >
      {groups.map((g) => (
        <button
          key={g}
          ref={(node) => {
            if (node) tabs.current.set(g, node);
            else tabs.current.delete(g);
          }}
          type="button"
          role="tab"
          id={`${id}-tab-${g}`}
          className="group-tab"
          aria-selected={group === g}
          aria-controls={`${id}-${g}`}
          tabIndex={group === g ? 0 : -1}
          onClick={() => {
            setGroup(g);
            if (open) fold();
          }}
        >
          {t(names[g])}
        </button>
      ))}
    </div>
  );
  const shown = groups.map((g) => (
    <div
      key={g}
      id={`${id}-${g}`}
      role="tabpanel"
      aria-labelledby={`${id}-tab-${g}`}
      className="group-panel"
      data-group={g}
      hidden={group !== g}
    >
      {panels[g]}
    </div>
  ));

  return side ? (
    <div className="group-side">
      <div className="group-names">
        <button ref={menu} type="button" className="btn group-menu" aria-expanded={open} aria-controls={`${id}-list`} onClick={() => setOpen(!open)}>
          <span className="sr-only">{`${label}:`}</span>{' '}
          {group !== undefined && t(names[group])}
          <LineIcon name="chevron" size={14} />
        </button>
        {list}
      </div>
      <div className="group-main">{shown}</div>
    </div>
  ) : (
    <>
      {list}
      {shown}
    </>
  );
}
