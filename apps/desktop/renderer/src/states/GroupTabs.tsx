import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useT, type MessageKey } from '../i18n';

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
  /** The names stand in a list beside the panel, for a screen with many groups. Up and down walk it too. */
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
    // On a narrow window the names are one row that scrolls: the chosen one comes into it.
    if (side) tabs.current.get(next)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  };

  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (group === undefined) return;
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
      role="tablist"
      aria-label={label}
      aria-orientation={side ? 'vertical' : undefined}
      className={side ? 'group-list' : 'group-tabs'}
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
          onClick={() => setGroup(g)}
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
      {list}
      <div className="group-main">{shown}</div>
    </div>
  ) : (
    <>
      {list}
      {shown}
    </>
  );
}
