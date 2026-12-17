import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { LOCALE_DIR, useLocale, useT, type MessageKey } from '../i18n';

interface GroupTabsProps<G extends string> {
  groups: readonly G[];
  names: Readonly<Record<G, MessageKey>>;
  /** The tab list's accessible name. */
  label: string;
  panels: Readonly<Record<G, ReactNode>>;
  /** The group shown, when the screen chooses it (a tile that opens another group); else kept here. */
  selected?: G;
  onSelect?: (group: G) => void;
}

/**
 * A screen split into groups, one shown at a time. Arrows follow the reading direction (in Arabic
 * the left arrow goes to the next group), Home and End jump to the ends. Every group stays mounted,
 * so a draft in one survives a visit to another.
 */
export function GroupTabs<G extends string>({ groups, names, label, panels, selected, onSelect }: GroupTabsProps<G>) {
  const t = useT();
  const locale = useLocale();
  const id = useId();
  const tabs = useRef(new Map<G, HTMLButtonElement>());
  const [own, setOwn] = useState<G | undefined>(groups[0]);
  const group = selected ?? own;
  const setGroup = (next: G) => {
    setOwn(next);
    onSelect?.(next);
  };

  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (group === undefined) return;
    const rtl = LOCALE_DIR[locale] === 'rtl';
    const at = groups.indexOf(group);
    const count = groups.length;
    const to: Record<string, number> = {
      [rtl ? 'ArrowLeft' : 'ArrowRight']: (at + 1) % count,
      [rtl ? 'ArrowRight' : 'ArrowLeft']: (at - 1 + count) % count,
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

  return (
    <>
      <div role="tablist" aria-label={label} className="group-tabs" onKeyDown={onTabKey}>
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
      {groups.map((g) => (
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
      ))}
    </>
  );
}
