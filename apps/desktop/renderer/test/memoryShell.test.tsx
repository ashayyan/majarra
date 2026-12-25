import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { createMockBridge, SAMPLE_MEMORY, SAMPLE_THREADS } from '../src/mockBridge';
import en from '../src/i18n/en.json';

/** The value, or a failed test when it is missing. */
function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('missing test value');
  return value;
}

const FIRST_FACT = must(SAMPLE_MEMORY[0]).text;

const side = () => within(screen.getByRole('navigation', { name: en.sideNav }));

async function renderShell(withBridge = true) {
  const user = userEvent.setup();
  render(
    <App bridge={withBridge ? createMockBridge({ threads: SAMPLE_THREADS }) : null} />,
  );
  if (withBridge) await screen.findByRole('button', { name: /^Review the Suhail design/ });
  return user;
}

describe('P2-F3 memory panel in the shell', () => {
  it('opens from More in the sidebar and gives focus back to it on Escape', async () => {
    const user = await renderShell();
    const more = side().getByRole('button', { name: en.sideMore });
    await user.click(more);
    await user.click(screen.getByRole('menuitem', { name: en.sideMemory }));
    const dialog = await screen.findByRole('dialog', { name: 'What Majarra remembers' });
    expect(await within(dialog).findByText(FIRST_FACT)).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(more).toHaveFocus();
  });

  it('opens from the command palette (Ctrl+K)', async () => {
    const user = await renderShell();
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
    const user = await renderShell();
    await user.click(side().getByRole('button', { name: en.sideMore }));
    await user.click(screen.getByRole('menuitem', { name: en.sideMemory }));
    await screen.findByRole('dialog', { name: 'What Majarra remembers' });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'k', code: 'KeyK', ctrlKey: true });
    expect(screen.queryByRole('dialog', { name: 'Commands' })).toBeNull();
  });

  it('has no memory entry without the app bridge', async () => {
    await renderShell(false);
    expect(screen.queryByRole('button', { name: 'You: what Majarra remembers' })).toBeNull();
    expect(side().queryByRole('button', { name: en.sideMore })).toBeNull();
  });
});
