import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';
import { I18nProvider, LOCALE_DIR, translate, useT } from '../src/i18n';

describe('message catalogues', () => {
  it('ar.json and en.json have exactly the same keys', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(ar).sort());
  });

  it('no message is empty', () => {
    for (const [locale, table] of Object.entries({ ar, en })) {
      for (const [key, value] of Object.entries(table)) {
        expect(value.trim(), `${locale}.${key}`).not.toBe('');
      }
    }
  });

  it('Arabic copy has no exclamation marks (ux-araby)', () => {
    for (const [key, value] of Object.entries(ar)) {
      expect(value, key).not.toMatch(/[!！]/);
    }
  });
});

describe('translate', () => {
  it('returns the message for the locale', () => {
    expect(translate('ar', 'addFirstBot')).toBe('أضف أول بوت');
    expect(translate('en', 'addFirstBot')).toBe('Add your first bot');
  });

  it('maps each locale to its writing direction', () => {
    expect(LOCALE_DIR).toEqual({ ar: 'rtl', en: 'ltr' });
  });
});

function Probe() {
  const t = useT();
  return <p>{t('botsNav')}</p>;
}

describe('I18nProvider', () => {
  it('defaults to Arabic without a provider', () => {
    render(<Probe />);
    expect(screen.getByText('البوتات')).toBeInTheDocument();
  });

  it('switches strings and sets lang and dir on the document', () => {
    const { rerender } = render(
      <I18nProvider locale="en">
        <Probe />
      </I18nProvider>,
    );
    expect(screen.getByText('Bots')).toBeInTheDocument();
    expect(document.documentElement).toHaveAttribute('lang', 'en');
    expect(document.documentElement).toHaveAttribute('dir', 'ltr');

    rerender(
      <I18nProvider locale="ar">
        <Probe />
      </I18nProvider>,
    );
    expect(screen.getByText('البوتات')).toBeInTheDocument();
    expect(document.documentElement).toHaveAttribute('lang', 'ar');
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
  });
});
