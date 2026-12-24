import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { RowMenu } from '../states/RowMenu';
import type { SheetOp, SheetTab } from './api';

const NAME_MAX = 31;

/** The sheets of a book along its foot: go to one, add, rename and delete. */
export function SheetTabs({ tabs, now, id, readOnly, onSheet, onChange, onDelete, children }: {
  tabs: readonly SheetTab[];
  now: string;
  /** The id of what the tabs show. */
  id: string;
  readOnly: boolean;
  onSheet: (name: string) => void;
  /** True when it was done. */
  onChange: (op: SheetOp) => Promise<boolean>;
  onDelete: (name: string) => void;
  /** What stands at the end: the sum of what is chosen. */
  children: ReactNode;
}) {
  const t = useT();
  const strip = useRef<HTMLDivElement>(null);
  const [name, setName] = useState<string | null>(null);

  const free = () => {
    for (let n = tabs.length + 1; ; n++) {
      const next = fillTemplate(t('sheetNewName'), { n: String(n) });
      if (!tabs.some((x) => x.name.toLowerCase() === next.toLowerCase())) return next;
    }
  };
  const add = async () => {
    const next = free();
    if (await onChange({ op: 'addSheet', name: next })) onSheet(next);
  };
  const rename = async () => {
    const next = name?.trim() ?? '';
    setName(null);
    if (next === '' || next === now) return;
    if (await onChange({ op: 'renameSheet', sheet: now, name: next })) onSheet(next);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const at = tabs.findIndex((x) => x.name === now);
    const to = { ArrowRight: (at + 1) % tabs.length, ArrowLeft: (at - 1 + tabs.length) % tabs.length, Home: 0, End: tabs.length - 1 }[e.key];
    const next = to === undefined ? undefined : tabs[to];
    if (!next) return;
    e.preventDefault();
    onSheet(next.name);
    strip.current?.querySelectorAll<HTMLElement>('[role="tab"]')[to ?? 0]?.focus();
  };

  return (
    <footer className="sv-foot">
      <div ref={strip} className="tabs sv-tabs" role="tablist" aria-label={t('sheetSheets')} onKeyDown={onKeyDown}>
        {tabs.map((tab) => (
          <button key={tab.name} type="button" role="tab" aria-selected={tab.name === now} aria-controls={id} tabIndex={tab.name === now ? 0 : -1} hidden={name !== null && tab.name === now} onClick={() => onSheet(tab.name)} onDoubleClick={() => !readOnly && setName(tab.name)}>
            <bdi>{tab.name}</bdi>
          </button>
        ))}
      </div>
      {name !== null && (
        <input
          className="sv-tab-name"
          autoFocus
          maxLength={NAME_MAX}
          aria-label={t('sheetSheetName')}
          value={name}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => void rename()}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter') void rename();
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            setName(null);
          }}
        />
      )}
      {!readOnly && (
        <>
          <button type="button" className="btn btn-icon" aria-label={t('sheetAddSheet')} title={t('sheetAddSheet')} onClick={() => void add()}>
            <LineIcon name="plus" />
          </button>
          <RowMenu
            label={fillTemplate(t('sheetSheetMore'), { name: now })}
            items={[
              { id: 'rename', icon: 'edit', label: t('sheetRenameSheet'), run: () => setName(now) },
              ...(tabs.length > 1 ? [{ id: 'delete', icon: 'trash' as const, label: t('sheetDeleteSheet'), bad: true, run: () => onDelete(now) }] : []),
            ]}
          />
        </>
      )}
      {children}
    </footer>
  );
}
