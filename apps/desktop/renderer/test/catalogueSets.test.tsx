import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConnectionsScreen } from '../src/connections/ConnectionsScreen';
import en from '../src/i18n/en.json';
import type { MajarraBridge } from '../src/bridge';
import { createMockBridge } from '../src/mockBridge';


// P12-K5: a set of apps is a search the person can start with one press; the words go to main
// as an ordinary search, which finds the vetted apps in the set.
function renderScreen() {
  const inner = createMockBridge();
  const invoke = vi.fn((channel: string, payload?: unknown) => inner.invoke(channel as never, payload as never));
  const bridge = { ...inner, invoke } as unknown as MajarraBridge;
  render(
    <main>
        <ConnectionsScreen bridge={bridge} onClose={vi.fn()} />
      </main>,
  );
  fireEvent.click(screen.getByRole('tab', { name: en.connGroupCatalogue }));
  return { invoke };
}

const searches = (invoke: { mock: { calls: unknown[][] } }) =>
  invoke.mock.calls.filter(([channel]) => channel === 'catalogue.search').map(([, payload]) => (payload as { query?: string }).query);

describe('P12-K5 small business apps', () => {
  it('fills the search with the set words and searches for them', async () => {
    const user = userEvent.setup();
    const { invoke } = renderScreen();
    const button = await screen.findByRole('button', { name: 'Apps for a small business' });
    expect(button).toHaveAttribute('aria-pressed', 'false');
    await user.click(button);
    expect(screen.getByRole('searchbox', { name: 'Search apps' })).toHaveValue('small business');
    expect(button).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(searches(invoke)).toContain('small business'));
  });
});
