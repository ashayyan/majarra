import { useCountUp } from './motion/useCountUp';
import { useLocale, useT, type Locale } from './i18n';

export type KpiSize = 'main' | 'secondary';

// Jersey 10 only has Latin digits, so Arabic uses the Latin numbering system (BRAND.md §4).
const FORMATTERS: Record<Locale, Intl.NumberFormat> = {
  ar: new Intl.NumberFormat('ar-u-nu-latn', { maximumFractionDigits: 0 }),
  en: new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }),
};

export function formatKpi(value: number, locale: Locale): string | null {
  return Number.isFinite(value) ? FORMATTERS[locale].format(value) : null;
}

interface KpiNumberProps {
  label: string;
  value: number;
  /** main = 36px, secondary = 24px. Never smaller (CI run 48476064589). */
  size?: KpiSize;
}

export function KpiNumber({ label, value, size = 'main' }: KpiNumberProps) {
  const locale = useLocale();
  const t = useT();
  // STYLE.md §5: the number rolls to a new value; the data value is always the real one.
  const text = formatKpi(useCountUp(value), locale);

  return (
    <div role="group" aria-label={label} className="card kpi">
      <span className="kpi-label">{label}</span>
      {text === null ? (
        <span className={`num-display num-display--${size}`} dir="ltr" aria-label={t('kpiNoValue')}>
          {t('kpiNoValueMark')}
        </span>
      ) : (
        <data className={`num-display num-display--${size}`} dir="ltr" value={String(value)}>
          {text}
        </data>
      )}
    </div>
  );
}
