import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { I18nProvider, type Locale } from '../src/i18n';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS } from '../src/mockBridge';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';

/** GU-2 (Grok Bot 1.10.0 parity): hide a bot from the rail and bring it back. */

function renderShell(locale: Locale = 'en') {
  const mock = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual', bots: SAMPLE_BOTS.slice(0, 2) });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { ...mock, channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  const user = userEvent.setup();
  const view = render(
    <I18nProvider locale={locale}>
      <App bridge={bridge} />
    </I18nProvider>,
  );
  const rail = screen.getByRole('navigation', { name: locale === 'ar' ? 'المجرة' : 'Galaxy' });
  const region = () => within(rail).getByRole('region', { name: /^(Bots|البوتات)$/ });
  return { user, rail, region, invoke, view };
}

describe('hidden bots (GU-2)', () => {
  it('Hide in the bot editor tucks the bot away; Show brings it back; nothing reaches main', async () => {
    const { user, region, invoke } = renderShell();
    await user.click(await within(region()).findByRole('button', { name: 'General, Idle: edit' }));
    const sheet = await screen.findByRole('dialog');
    await user.click(within(sheet).getByRole('button', { name: 'Hide from the galaxy' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(region()).queryByRole('button', { name: 'General, Idle: edit' })).toBeNull();
    // The count still counts every bot: a hidden bot is still a planet in your sky.
    expect(within(region()).getByLabelText('2 of 8 planets in your sky')).toBeInTheDocument();
    const toggle = within(region()).getByRole('button', { name: 'Hidden bots (1)' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(within(region()).queryByRole('button', { name: 'Show General in the galaxy' })).toBeNull();
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(within(region()).getByText('Hidden bots still work in their rooms and routines.')).toBeInTheDocument();
    await user.click(within(region()).getByRole('button', { name: 'Show General in the galaxy' }));
    expect(within(region()).getByRole('button', { name: 'General, Idle: edit' })).toBeInTheDocument();
    expect(within(region()).queryByRole('button', { name: /^Hidden bots/ })).toBeNull();
    // Hiding is a view choice on this PC only: no bot.update, no bot.delete.
    expect(invoke.mock.calls.some(([c]) => c === 'bot.update' || c === 'bot.delete')).toBe(false);
  });

  it('stays hidden after the app opens again, and reads in Arabic', async () => {
    const first = renderShell('ar');
    await first.user.click(await within(first.region()).findByRole('button', { name: /^الباحث/ }));
    await first.user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'أخفِه من المجرة' }));
    await waitFor(() => expect(within(first.region()).queryByRole('button', { name: /^الباحث/ })).toBeNull());
    first.view.unmount();
    const again = renderShell('ar');
    await within(again.region()).findByRole('button', { name: /^General/ });
    expect(within(again.region()).queryByRole('button', { name: /^الباحث/ })).toBeNull();
    expect(within(again.region()).getByRole('button', { name: 'البوتات المخفية (1)' })).toBeInTheDocument();
  });

  it('a stored list that is not a list of ids hides nothing', async () => {
    localStorage.setItem('majarra.rail.hidden-bots', '{"not":"a list"}');
    const { region } = renderShell();
    expect(await within(region()).findByRole('button', { name: 'General, Idle: edit' })).toBeInTheDocument();
    expect(within(region()).queryByRole('button', { name: /^Hidden bots/ })).toBeNull();
  });
});
