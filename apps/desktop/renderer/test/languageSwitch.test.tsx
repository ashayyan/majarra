import { describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { readLocale } from '../src/bridge';
import { LocaleRoot } from '../src/i18n';
import { createMockBridge, type MockBridge } from '../src/mockBridge';
import { one } from './sprites/helpers';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';

function renderApp(bridge: MockBridge | null, initialLocale: 'ar' | 'en' = 'ar') {
  return render(
    <LocaleRoot initialLocale={initialLocale} bridge={bridge}>
      <App bridge={bridge} />
    </LocaleRoot>,
  );
}

const html = () => document.documentElement;
const header = () => one<HTMLElement>(document, 'header.topbar');

/**
 * Runs a palette command by its label, as a person would from the title bar's Commands button.
 * The label goes in as one paste, not key by key: typing a long Arabic label one key at a time
 * re-filtered the palette per key and took seconds on Windows runners, past the test's limit, and
 * the typing went on into the next test. Enter waits until the command is the active option.
 */
async function runCommand(user: ReturnType<typeof userEvent.setup>, label: string) {
  await user.click(within(header()).getByRole('button', { name: /الأوامر|Commands/ }));
  const palette = await screen.findByRole('dialog', { name: new RegExp(`^(${ar.paletteTitle}|${en.paletteTitle})$`) });
  const box = within(palette).getByRole('combobox');
  await user.paste(label);
  expect(box).toHaveValue(label);
  // The active option is the one Enter runs.
  await waitFor(() => expect(document.getElementById(box.getAttribute('aria-activedescendant') ?? '')).toHaveTextContent(label));
  await user.keyboard('{Enter}');
}

/** DESIGN.md F3: the language switch lives in Settings, General. Resolves once it is shown. */
async function openSettings(user: ReturnType<typeof userEvent.setup>, locale: 'ar' | 'en' = 'ar') {
  await runCommand(user, (locale === 'ar' ? ar : en).cmdSettings);
  await screen.findByRole('group', { name: locale === 'ar' ? 'اللغة' : 'Language' });
}

describe('language switch (D21)', () => {
  it('shows both languages in Settings, the current one pressed, and none in the title bar', async () => {
    const user = userEvent.setup();
    renderApp(createMockBridge());
    expect(within(header()).queryByRole('group', { name: 'اللغة' })).toBeNull();
    await openSettings(user);
    const group = screen.getByRole('group', { name: 'اللغة' });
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

    await openSettings(user);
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

    await openSettings(user, 'en');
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
    await openSettings(user);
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
    await openSettings(user, 'en');
    expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('still switches from the palette on a plain Vite page with no bridge', async () => {
    const user = userEvent.setup();
    renderApp(null);
    await runCommand(user, 'English');
    expect(html()).toHaveAttribute('dir', 'ltr');
  });

  it('keeps the new language for this session when saving fails', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge({ fail: { 'settings.setLocale': 'INTERNAL' } });
    renderApp(bridge);
    await openSettings(user);
    await user.click(screen.getByRole('button', { name: 'English' }));
    expect(html()).toHaveAttribute('dir', 'ltr');
    expect(bridge.locale()).toBe('ar');
  });
});
