import { describe, expect, it } from 'vitest';
import { render, renderHook, screen } from '@testing-library/react';
import en from '../src/i18n/en.json';
import { translate, useT } from '../src/i18n';

describe('message catalogue', () => {
  it('no message is empty', () => {
    for (const [key, value] of Object.entries(en)) expect(value.trim(), key).not.toBe('');
  });
});

describe('translate', () => {
  it('returns the message for the key', () => {
    expect(translate('addFirstBot')).toBe(en.addFirstBot);
  });
});

function Probe() {
  const t = useT();
  return <p>{t('botsNav')}</p>;
}

describe('useT', () => {
  it('reads the catalogue with no provider', () => {
    render(<Probe />);
    expect(screen.getByText(en.botsNav)).toBeInTheDocument();
  });

  it('keeps the same function between renders', () => {
    const { result, rerender } = renderHook(() => useT());
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });
});
