/** P12-L1: which actions need a yes, in settings. Spend and passwords always ask. */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '../src/i18n';
import { createMockBridge, type MockBridgeOptions } from '../src/mockBridge';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import { YesRulesSection } from '../src/approval/YesRulesSection';
import { readYesRules, setYesRules } from '../src/approval/yesRules';
import en from '../src/i18n/en.json';
import ar from '../src/i18n/ar.json';

const DEFAULTS = { send: 'bot_level', publish: 'bot_level', delete: 'bot_level', write: 'bot_level', spend: 'ask', password: 'ask' } as const;

function setup(opts: MockBridgeOptions = {}, locale: 'en' | 'ar' = 'en') {
  const mock = createMockBridge(opts);
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { ...mock, invoke: invoke as MajarraBridge['invoke'] };
  render(
    <I18nProvider locale={locale}>
      <YesRulesSection bridge={bridge} />
    </I18nProvider>,
  );
  return { bridge, invoke, mock, user: userEvent.setup() };
}

describe('yes rules readers (P12-L1)', () => {
  it('reads exactly the six fields, with spend and passwords asking', () => {
    expect(readYesRules(DEFAULTS)).toEqual(DEFAULTS);
    expect(readYesRules({ ...DEFAULTS, send: 'no_ask' })).toEqual({ ...DEFAULTS, send: 'no_ask' });
    expect(readYesRules({ ...DEFAULTS, spend: 'no_ask' })).toBeNull();
    expect(readYesRules({ ...DEFAULTS, password: 'bot_level' })).toBeNull();
    expect(readYesRules({ ...DEFAULTS, send: 'sometimes' })).toBeNull();
    expect(readYesRules({ ...DEFAULTS, extra: 1 })).toBeNull();
    expect(readYesRules(null)).toBeNull();
  });

  it('always sends spend and password as ask', async () => {
    const invoke = vi.fn(async () => ({ ok: true, data: DEFAULTS }));
    const bridge = { ...createMockBridge(), invoke } as unknown as MajarraBridge;
    await setYesRules(bridge, { ...DEFAULTS, spend: 'no_ask', password: 'no_ask' } as never);
    expect(invoke).toHaveBeenCalledWith('settings.setYesRules', DEFAULTS);
  });
});

describe('Which actions need a yes (P12-L1)', () => {
  it('shows each kind with the bot’s setting chosen, and spend and passwords always asking', async () => {
    setup();
    const send = await screen.findByRole('group', { name: en.yesRulesSend });
    expect(within(send).getByRole('radio', { name: en.yesRulesBotLevel })).toBeChecked();
    for (const name of [en.yesRulesPublish, en.yesRulesDelete, en.yesRulesWrite]) {
      expect(screen.getByRole('group', { name })).toBeInTheDocument();
    }
    expect(screen.getByText(en.yesRulesSpendLocked)).toBeInTheDocument();
    expect(screen.getByText(en.yesRulesPasswordLocked)).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: /money|password/i })).not.toBeInTheDocument();
  });

  it('saves a choice', async () => {
    const { user, invoke } = setup();
    const deleting = await screen.findByRole('group', { name: en.yesRulesDelete });
    await user.click(within(deleting).getByRole('radio', { name: en.yesRulesAsk }));
    await waitFor(() => expect(within(deleting).getByRole('radio', { name: en.yesRulesAsk })).toBeChecked());
    expect(invoke).toHaveBeenCalledWith('settings.setYesRules', { ...DEFAULTS, delete: 'ask' });
  });

  it('says so when a change was not saved', async () => {
    const mock = createMockBridge();
    const invoke = vi.fn((channel: BridgeChannel, payload: unknown) =>
      channel === 'settings.setYesRules' ? Promise.resolve({ ok: false, error: { code: 'INTERNAL', message: '' } }) : mock.invoke(channel, payload as never),
    );
    const bridge: MajarraBridge = { ...mock, invoke: invoke as MajarraBridge['invoke'] };
    render(
      <I18nProvider locale="en">
        <YesRulesSection bridge={bridge} />
      </I18nProvider>,
    );
    const user = userEvent.setup();
    const send = await screen.findByRole('group', { name: en.yesRulesSend });
    await user.click(within(send).getByRole('radio', { name: en.yesRulesNoAsk }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.yesRulesSaveFailed);
    expect(within(send).getByRole('radio', { name: en.yesRulesBotLevel })).toBeChecked();
  });

  it('stays out of the way where main has no such setting', async () => {
    setup({ yesRulesAvailable: false });
    await waitFor(() => expect(screen.queryByText(en.yesRulesLoading)).not.toBeInTheDocument());
    expect(screen.queryByRole('group', { name: en.yesRulesSend })).not.toBeInTheDocument();
  });

  it('reads in Arabic', async () => {
    setup({ yesRules: { write: 'no_ask' } }, 'ar');
    const write = await screen.findByRole('group', { name: ar.yesRulesWrite });
    expect(within(write).getByRole('radio', { name: ar.yesRulesNoAsk })).toBeChecked();
  });
});

describe('auto review toggle (P12-L3)', () => {
  it('starts off, turns on, and says it can only make a step ask', async () => {
    const { invoke, user } = setup();
    const box = await screen.findByRole('checkbox', { name: en.autoReviewLabel });
    expect(box).not.toBeChecked();
    expect(box).toHaveAccessibleDescription(en.autoReviewHint);
    await user.click(box);
    await waitFor(() => expect(box).toBeChecked());
    expect(invoke).toHaveBeenCalledWith('settings.setAutoReview', { enabled: true });
  });

  it('shows the saved state in Arabic, and is hidden when main has no such setting', async () => {
    setup({ autoReview: true }, 'ar');
    expect(await screen.findByRole('checkbox', { name: ar.autoReviewLabel })).toBeChecked();
  });

  it('is hidden on an older main', async () => {
    setup({ yesRulesAvailable: false });
    await waitFor(() => expect(screen.queryByRole('checkbox')).toBeNull());
  });
});
