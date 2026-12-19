import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { I18nProvider } from '../src/i18n';
import { formatKpi, KpiNumber } from '../src/KpiNumber';
import ar from '../src/i18n/ar.json';

describe('formatKpi', () => {
  it('uses Latin digits in Arabic, because Jersey 10 has no Arabic-Indic digits', () => {
    expect(formatKpi(128450, 'ar')).toBe('128,450');
    expect(formatKpi(128450, 'en')).toBe('128,450');
  });

  it('rounds to whole numbers', () => {
    expect(formatKpi(41.6, 'ar')).toBe('42');
  });

  it('returns null for values that are not finite numbers', () => {
    expect(formatKpi(Number.NaN, 'ar')).toBeNull();
    expect(formatKpi(Number.POSITIVE_INFINITY, 'ar')).toBeNull();
  });
});

describe('KpiNumber', () => {
  it('renders a labelled group with the number in the main pixel size by default', () => {
    render(<KpiNumber label="رسائل اليوم" value={1234} />);
    const group = screen.getByRole('group', { name: 'رسائل اليوم' });
    const value = within(group).getByText('1,234');
    expect(value).toHaveClass('num-display', 'num-display--main');
    expect(value).toHaveAttribute('dir', 'ltr');
    expect(value.tagName).toBe('DATA');
    expect(value).toHaveAttribute('value', '1234');
  });

  it('uses the secondary size when asked', () => {
    render(<KpiNumber label="المحادثات" value={7} size="secondary" />);
    expect(screen.getByText('7')).toHaveClass('num-display', 'num-display--secondary');
  });

  it('shows a placeholder for a missing value instead of NaN', () => {
    render(
      <I18nProvider locale="ar">
        <KpiNumber label="رسائل اليوم" value={Number.NaN} />
      </I18nProvider>,
    );
    const group = screen.getByRole('group', { name: 'رسائل اليوم' });
    expect(group).not.toHaveTextContent('NaN');
    expect(within(group).getByLabelText(ar.kpiNoValue)).toBeInTheDocument();
  });
});
