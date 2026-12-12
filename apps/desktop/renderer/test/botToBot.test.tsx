/** P12-H5: the switch that lets bots bring each other in, and its bridge reader. */
import { describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '../src/i18n';
import { createMockBridge, type MockBridgeOptions } from '../src/mockBridge';
import { BotToBotSection } from '../src/rooms/BotToBotSection';
import { readBotToBot } from '../src/rooms/botToBot';
import en from '../src/i18n/en.json';
import ar from '../src/i18n/ar.json';

const renderSection = (opts: MockBridgeOptions = {}, locale: 'en' | 'ar' = 'en') => {
  const mock = createMockBridge(opts);
  const view = render(
    <I18nProvider locale={locale}>
      <BotToBotSection bridge={mock} />
    </I18nProvider>,
  );
  return { mock, view, user: userEvent.setup() };
};

describe('P12-H5 bots talking to each other', () => {
  it('reads main’s answer field by field', () => {
    expect(readBotToBot({ on: true })).toBe(true);
    expect(readBotToBot({ on: false })).toBe(false);
    for (const bad of [null, {}, { on: 'yes' }, { on: true, x: 1 }]) expect(readBotToBot(bad)).toBeNull();
  });

  it('is on by default, and turning it off saves and says what changes', async () => {
    const { mock, user } = renderSection();
    const box = await screen.findByRole('checkbox', { name: en.botToBotLabel });
    expect(box).toBeChecked();
    expect(screen.getByText(en.botToBotOnHint)).toBeInTheDocument();
    await user.click(box);
    expect(box).not.toBeChecked();
    expect(mock.botToBot()).toBe(false);
    expect(screen.getByText(en.botToBotOffHint)).toBeInTheDocument();
  });

  it('shows in Arabic', async () => {
    renderSection({ botToBot: false }, 'ar');
    expect(await screen.findByRole('checkbox', { name: ar.botToBotLabel })).not.toBeChecked();
    expect(screen.getByRole('heading', { name: ar.botToBotTitle })).toBeInTheDocument();
  });

  it('says so when a save fails, and keeps the old value', async () => {
    const { user } = renderSection({ fail: { 'settings.setBotToBot': 'INTERNAL' } });
    const box = await screen.findByRole('checkbox', { name: en.botToBotLabel });
    await user.click(box);
    expect(await screen.findByRole('alert')).toHaveTextContent(en.botToBotSaveFailed);
    expect(box).toBeChecked();
  });

  it('stays out of the way when main has no such setting', async () => {
    const { view } = renderSection({ fail: { 'settings.getBotToBot': 'NOT_IMPLEMENTED' } });
    await waitFor(() => expect(view.container.querySelector('.bot-to-bot-settings')).toBeNull());
  });
});
