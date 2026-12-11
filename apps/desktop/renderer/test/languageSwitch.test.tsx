import { describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { readLocale } from '../src/bridge';
import { LocaleRoot } from '../src/i18n';
import { createMockBridge, type MockBridge } from '../src/mockBridge';

function renderApp(bridge: MockBridge | null, initialLocale: 'ar' | 'en' = 'ar') {
  return render(
    <LocaleRoot initialLocale={initialLocale} bridge={bridge}>
      <App bridge={bridge} />
    </LocaleRoot>,
  );
}

const html = () => document.documentElement;

describe('language switch (D21)', () => {
  it('shows both languages in the header, the current one pressed', () => {
    renderApp(createMockBridge());
    const group = screen.getByRole('group', { name: 'اللغة' });
    expect(group.closest('header.topbar')).not.toBeNull();
    expect(within(group).getByRole('button', { name: 'العربية' })).toHaveAttribute('aria-pressed', 'true');
    const english = within(group).getByRole('button', { name: 'English' });
    expect(english).toHaveAttribute('aria-pressed', 'false');
    // Each name is marked in its own language for screen readers.
    expect(english).toHaveAttribute('lang', 'en');
    expect(within(group).getByRole('button', { name: 'العربية' })).toHaveAttribute('lang', 'ar');
  });

  it('switches the whole UI to English, left to right, and saves the choice', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge();
    renderApp(bridge);
    expect(html()).toHaveAttribute('dir', 'rtl');
    expect(html()).toHaveAttribute('lang', 'ar');

    await user.click(screen.getByRole('button', { name: 'English' }));

    expect(html()).toHaveAttribute('dir', 'ltr');
    expect(html()).toHaveAttribute('lang', 'en');
    expect(screen.getByRole('navigation', { name: 'Galaxy' })).toBeInTheDocument();
    const group = screen.getByRole('group', { name: 'Language' });
    expect(within(group).getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(bridge.locale()).toBe('en'));
  });

  it('switches back to Arabic, right to left, from the keyboard', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge({ locale: 'en' });
    renderApp(bridge, 'en');
    expect(html()).toHaveAttribute('dir', 'ltr');

    screen.getByRole('button', { name: 'العربية' }).focus();
    await user.keyboard('{Enter}');

    expect(html()).toHaveAttribute('dir', 'rtl');
    expect(html()).toHaveAttribute('lang', 'ar');
    expect(screen.getByRole('navigation', { name: 'المجرة' })).toBeInTheDocument();
    await waitFor(() => expect(bridge.locale()).toBe('ar'));
  });

  it('opens in the saved language after a restart', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge();
    const first = renderApp(bridge);
    await user.click(screen.getByRole('button', { name: 'English' }));
    await waitFor(() => expect(bridge.locale()).toBe('en'));
    first.unmount();
    html().setAttribute('dir', 'rtl');
    html().setAttribute('lang', 'ar');

    // main.tsx reads the saved locale before the first render.
    const saved = await readLocale(bridge);
    expect(saved).toBe('en');
    renderApp(bridge, saved ?? 'ar');
    expect(html()).toHaveAttribute('dir', 'ltr');
    expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('still switches on a plain Vite page with no bridge', async () => {
    const user = userEvent.setup();
    renderApp(null);
    await user.click(screen.getByRole('button', { name: 'English' }));
    expect(html()).toHaveAttribute('dir', 'ltr');
  });

  it('keeps the new language for this session when saving fails', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge({ fail: { 'settings.setLocale': 'INTERNAL' } });
    renderApp(bridge);
    await user.click(screen.getByRole('button', { name: 'English' }));
    expect(html()).toHaveAttribute('dir', 'ltr');
    expect(bridge.locale()).toBe('ar');
  });
});
