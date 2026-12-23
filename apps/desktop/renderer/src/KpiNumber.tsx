import { useCountUp } from './motion/useCountUp';
import { useT } from './i18n';

export type KpiSize = 'main' | 'secondary';

const WHOLE = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

export function formatKpi(value: number): string | null {
  return Number.isFinite(value) ? WHOLE.format(value) : null;
}

interface KpiNumberProps {
  label: string;
  value: number;
  /** main = 36px, secondary = 24px. Never smaller (CI run 48476064589). */
  size?: KpiSize;
}

export function KpiNumber({ label, value, size = 'main' }: KpiNumberProps) {
  const t = useT();
  // STYLE.md §5: the number rolls to a new value; the data value is always the real one.
  const text = formatKpi(useCountUp(value));

  return (
    <div role="group" aria-label={label} className="card kpi">
      <span className="kpi-label">{label}</span>
      {text === null ? (
        <span className={`num-pixel num-pixel--${size}`} aria-label={t('kpiNoValue')}>
          {t('kpiNoValueMark')}
        </span>
      ) : (
        <data className={`num-pixel num-pixel--${size}`} value={String(value)}>
          {text}
        </data>
      )}
    </div>
  );
}
