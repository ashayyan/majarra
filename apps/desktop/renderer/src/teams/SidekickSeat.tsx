import { useId, type ReactNode } from 'react';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { TEAM_ASKS_MAX } from './model';

interface SidekickSeatProps {
  /** The sidekick's tile; undefined while the team has none. */
  children?: ReactNode;
  quick: boolean;
  asks: number;
  /** False when the team is full. */
  canAdd: boolean;
  onAdd: () => void;
  onQuick: (quick: boolean) => void;
  onAsks: (asks: number) => void;
}

/** The sidekick's own place under the steps: a fast helper the roles ask while they work. It is in no step. */
export function SidekickSeat({ children, quick, asks, canAdd, onAdd, onQuick, onAsks }: SidekickSeatProps) {
  const t = useT();
  const id = useId();
  return (
    <section className="team-side" aria-labelledby={`${id}-title`}>
      <div className="team-side-head">
        <h3 id={`${id}-title`}>{t('teamKindSidekick')}</h3>
        <p className="field-hint">{t('teamSidekickAbout')}</p>
      </div>
      {children ?? (
        <button type="button" className="team-add" aria-disabled={!canAdd || undefined} data-focus="sidekick" onClick={() => canAdd && onAdd()}>
          <span className="team-add-ring">
            <LineIcon name="plus" />
          </span>
          {t('teamSidekickAdd')}
        </button>
      )}
      {children !== undefined && (
        <div className="team-side-rules">
          <label className="setting">
            <span>{t('teamQuick')}</span>
            <input type="checkbox" role="switch" checked={quick} onChange={(e) => onQuick(e.target.checked)} />
          </label>
          <label className="setting">
            <span>{t('teamAsks')}</span>
            <select className="field" value={asks} onChange={(e) => onAsks(Number(e.target.value))}>
              {[...new Set([1, 3, 5, 10, 20, TEAM_ASKS_MAX, asks])]
                .sort((a, b) => a - b)
                .map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
            </select>
          </label>
        </div>
      )}
    </section>
  );
}
