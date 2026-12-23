import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { formatKpi, KpiNumber } from '../src/KpiNumber';
import en from '../src/i18n/en.json';

describe('formatKpi', () => {
  it('groups thousands in Latin digits', () => {
    expect(formatKpi(128450)).toBe('128,450');
  });

  it('rounds to whole numbers', () => {
    expect(formatKpi(41.6)).toBe('42');
  });

  it('returns null for values that are not finite numbers', () => {
    expect(formatKpi(Number.NaN)).toBeNull();
    expect(formatKpi(Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe('KpiNumber', () => {
  it('renders a labelled group with the number in the main pixel size by default', () => {
    render(<KpiNumber label="Messages today" value={1234} />);
    const group = screen.getByRole('group', { name: 'Messages today' });
    const value = within(group).getByText('1,234');
    expect(value).toHaveClass('num-pixel', 'num-pixel--main');
    expect(value.tagName).toBe('DATA');
    expect(value).toHaveAttribute('value', '1234');
  });

  it('uses the secondary size when asked', () => {
    render(<KpiNumber label="Chats" value={7} size="secondary" />);
    expect(screen.getByText('7')).toHaveClass('num-pixel', 'num-pixel--secondary');
  });

  it('shows a placeholder for a missing value instead of NaN', () => {
    render(
      <KpiNumber label="Messages today" value={Number.NaN} />,
    );
    const group = screen.getByRole('group', { name: 'Messages today' });
    expect(group).not.toHaveTextContent('NaN');
    expect(within(group).getByLabelText(en.kpiNoValue)).toBeInTheDocument();
  });
});
