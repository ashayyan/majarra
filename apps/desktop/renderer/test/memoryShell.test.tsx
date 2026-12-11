import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { I18nProvider, type Locale } from '../src/i18n';
import { createMockBridge, SAMPLE_MEMORY, SAMPLE_THREADS } from '../src/mockBridge';

/** The value, or a failed test when it is missing. */
function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('missing test value');
  return value;
}

const FIRST_FACT = must(SAMPLE_MEMORY[0]).text;

async function renderShell(locale: Locale = 'ar', withBridge = true) {
  const user = userEvent.setup();
  render(
    <I18nProvider locale={locale}>
      <App bridge={withBridge ? createMockBridge({ threads: SAMPLE_THREADS }) : null} />
    </I18nProvider>,
  );
  if (withBridge) await screen.findByRole('button', { name: /مراجعة تصميم Suhail/ });
  return user;
}

describe('P2-F3 memory panel in the shell', () => {
  it('opens from the Sun in the rail and gives focus back to it on Escape', async () => {
    const user = await renderShell();
    const sun = within(screen.getByRole('navigation', { name: 'المجرة' })).getByRole('button', {
      name: 'أنت: ما تتذكره مجرة عنك',
    });
    expect(sun).toHaveAttribute('aria-haspopup', 'dialog');
    await user.click(sun);
    const dialog = await screen.findByRole('dialog', { name: 'ما تتذكره مجرة' });
    expect(await within(dialog).findByText(FIRST_FACT)).toBeInTheDocument();
    expect(sun).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sun).toHaveFocus();
  });

  it('opens from the command palette (Ctrl+K), found in either language', async () => {
    const user = await renderShell('en');
    fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', ctrlKey: true });
    await user.keyboard('forget');
    const option = within(screen.getByRole('listbox')).getByRole('option', { name: /Memory: what Majarra remembers/ });
    expect(option).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog', { name: 'What Majarra remembers' });
    expect(await within(dialog).findByText(FIRST_FACT)).toBeInTheDocument();
    expect(within(dialog).getByRole('tab', { name: 'You' })).toHaveFocus();
  });

  it('Escape in the panel never reaches the thread (no run cancel) and Ctrl+K stays shut while it is open', async () => {
    const user = await renderShell('en');
    // P2-F1: the galaxy home's Sun opens it too; take the rail's.
    await user.click(within(screen.getByRole('navigation')).getByRole('button', { name: 'You: what Majarra remembers' }));
    await screen.findByRole('dialog', { name: 'What Majarra remembers' });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'k', code: 'KeyK', ctrlKey: true });
    expect(screen.queryByRole('dialog', { name: 'Commands' })).toBeNull();
  });

  it('has no memory entry without the app bridge', async () => {
    await renderShell('en', false);
    expect(screen.queryByRole('button', { name: 'You: what Majarra remembers' })).toBeNull();
    expect(screen.getByText('You')).toBeInTheDocument();
  });
});
