import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConnectionsScreen } from '../src/connections/ConnectionsScreen';
import { I18nProvider, type Locale } from '../src/i18n';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';
import type { MajarraBridge } from '../src/bridge';
import { createMockBridge } from '../src/mockBridge';

const WORDS = { ar, en } as const;

// P12-K5: a set of apps is a search the person can start with one press; the words go to main
// as an ordinary search, which finds the vetted apps in the set.
function renderScreen(locale: Locale) {
  const inner = createMockBridge();
  const invoke = vi.fn((channel: string, payload?: unknown) => inner.invoke(channel as never, payload as never));
  const bridge = { ...inner, invoke } as unknown as MajarraBridge;
  render(
    <I18nProvider locale={locale}>
      <main>
        <ConnectionsScreen bridge={bridge} onClose={vi.fn()} />
      </main>
    </I18nProvider>,
  );
  fireEvent.click(screen.getByRole('tab', { name: WORDS[locale].connGroupCatalogue }));
  return { invoke };
}

const searches = (invoke: { mock: { calls: unknown[][] } }) =>
  invoke.mock.calls.filter(([channel]) => channel === 'catalogue.search').map(([, payload]) => (payload as { query?: string }).query);

describe('P12-K5 small business apps', () => {
  it('fills the search with the set words and searches for them', async () => {
    const user = userEvent.setup();
    const { invoke } = renderScreen('en');
    const button = await screen.findByRole('button', { name: 'Apps for a small business' });
    expect(button).toHaveAttribute('aria-pressed', 'false');
    await user.click(button);
    expect(screen.getByRole('searchbox', { name: 'Search apps' })).toHaveValue('small business');
    expect(button).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(searches(invoke)).toContain('small business'));
  });

  it('uses the Arabic words in Arabic', async () => {
    const user = userEvent.setup();
    const { invoke } = renderScreen('ar');
    const group = await screen.findByRole('group', { name: 'مجموعات تطبيقات' });
    await user.click(group.querySelector('button') as HTMLButtonElement);
    const words = 'أعمال صغيرة';
    await waitFor(() => expect(searches(invoke)).toContain(words));
  });
});
