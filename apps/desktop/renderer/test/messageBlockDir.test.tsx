import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { I18nProvider } from '../src/i18n';
import type { Locale } from '../src/i18n/locales';
import { Message } from '../src/messages/Message';

// Bidi bug: in the Arabic UI an English reply's list bullets sat on the far (right) edge, away
// from the left-aligned text, because the list took the rtl direction of the page. Each block
// now carries its own direction, from its own first strong letter.

const renderIn = (locale: Locale, text: string) =>
  render(
    <I18nProvider locale={locale}>
      <div dir={locale === 'ar' ? 'rtl' : 'ltr'}>
        <Message role="assistant" text={text} />
      </div>
    </I18nProvider>,
  );

describe('Message block direction', () => {
  it('gives an English list in the Arabic UI dir ltr, so its bullets sit beside the text', () => {
    const { container } = renderIn('ar', 'The plan:\n\n- **Phase 1.5**: speed\n- UX track');
    expect(container.querySelector('ul.msg-list')).toHaveAttribute('dir', 'ltr');
    expect(container.querySelector('p.msg-paragraph')).toHaveAttribute('dir', 'ltr');
  });

  it('gives an Arabic list in the English UI dir rtl', () => {
    const { container } = renderIn('en', '1. افتح الملف\n2. شغّل `pnpm test`');
    expect(container.querySelector('ol.msg-list')).toHaveAttribute('dir', 'rtl');
  });

  it('takes a list direction from its first item with a letter, past one that has none', () => {
    const { container } = renderIn('ar', '- 42\n- Install `pnpm`');
    expect(container.querySelector('ul.msg-list')).toHaveAttribute('dir', 'ltr');
  });

  it('leaves a block with no letters to inherit the page direction', () => {
    const { container } = renderIn('ar', '- 1.5\n- `x`');
    expect(container.querySelector('ul.msg-list')).not.toHaveAttribute('dir');
  });

  it('gives headings and paragraphs their own direction, and code stays ltr', () => {
    const { container } = renderIn('en', '## خطة الإطلاق\n\nنص عربي.\n\n```\nls\n```');
    expect(container.querySelector('.msg-heading')).toHaveAttribute('dir', 'rtl');
    expect(container.querySelector('p.msg-paragraph')).toHaveAttribute('dir', 'rtl');
    expect(container.querySelector('pre')).toHaveAttribute('dir', 'ltr');
  });
});
