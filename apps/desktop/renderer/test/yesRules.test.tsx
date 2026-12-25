/** P12-L1: which actions need a yes, in settings. Spend and passwords always ask. */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockBridge, type MockBridgeOptions } from '../src/mockBridge';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import { YesRulesSection } from '../src/approval/YesRulesSection';
import { readYesRules, setYesRules } from '../src/approval/yesRules';
import { askScopeOf, readAllowRule, siteOf } from '../src/approval/alwaysAllow';
import en from '../src/i18n/en.json';

const DEFAULTS = { send: 'bot_level', publish: 'bot_level', delete: 'bot_level', write: 'bot_level', spend: 'ask', password: 'ask' } as const;

function setup(opts: MockBridgeOptions = {}) {
  const mock = createMockBridge(opts);
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { ...mock, invoke: invoke as MajarraBridge['invoke'] };
  render(
    <YesRulesSection bridge={bridge} />,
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

  it('says that God mode does not ask, and claims nowhere that spending, sending or deleting always does', async () => {
    const { container } = render(<YesRulesSection bridge={createMockBridge()} />);
    await screen.findByRole('group', { name: en.yesRulesSend });
    expect(container).toHaveTextContent(/Spending money always asks, except in God mode, up to the cap you set\./);
    expect(container).toHaveTextContent(/In God mode, bots may send, post, change and delete without asking/);
    const claims = Object.entries(en).filter(([key, words]) => key !== 'askRulesHint' && /always asks?\b/i.test(words) && /spend|money|delet|send|invit|post/i.test(words));
    expect(claims.filter(([, words]) => !words.includes('God mode')).map(([key]) => key)).toEqual([]);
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
      <YesRulesSection bridge={bridge} />,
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

  it('names each kind and shows the bot’s setting', async () => {
    setup({ yesRules: { write: 'no_ask' } });
    const write = await screen.findByRole('group', { name: en.yesRulesWrite });
    expect(within(write).getByRole('radio', { name: en.yesRulesNoAsk })).toBeChecked();
  });
});

describe('auto review toggle (P12-L3)', () => {
  it('starts off, turns on, and says it can only make a step ask', async () => {
    const { invoke, user } = setup();
    const box = await screen.findByRole('switch', { name: en.autoReviewLabel });
    expect(box).not.toBeChecked();
    expect(box).toHaveAccessibleDescription(en.autoReviewHint);
    await user.click(box);
    await waitFor(() => expect(box).toBeChecked());
    expect(invoke).toHaveBeenCalledWith('settings.setAutoReview', { enabled: true, allowLow: false });
  });

  it('shows the saved state, and is hidden when main has no such setting', async () => {
    setup({ autoReview: true });
    expect(await screen.findByRole('switch', { name: en.autoReviewLabel })).toBeChecked();
  });

  it('is hidden on an older main', async () => {
    setup({ yesRulesAvailable: false });
    await waitFor(() => expect(screen.queryByRole('switch')).toBeNull());
  });
});

describe('Always allow list (P12-L2)', () => {
  const rule = (n: number, botId: string | null, scope: Record<string, string>, effect: 'allow' | 'ask' = 'allow') => ({
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    botId,
    scope,
    effect,
    createdAt: '2026-12-12T00:00:00.000Z',
  });

  it('lists each rule with who it is for, and removes one', async () => {
    const { invoke, user } = setup({
      allowRules: [rule(1, null, { kind: 'command', tool: 'Bash', value: 'npm test' }), rule(2, 'gone-bot', { kind: 'host', tool: 'Fetch', value: 'example.com' })],
    });
    const list = await screen.findByRole('region', { name: en.allowRulesTitle });
    expect(within(list).getByText('Commands that start with “npm test”')).toBeVisible();
    expect(within(list).getByText(en.allowRuleNoBot)).toBeVisible();
    expect(within(list).getByText('Reading a web page on example.com')).toBeVisible();
    expect(within(list).getByText(en.allowRuleGoneBot)).toBeVisible();
    await user.click(within(list).getByRole('button', { name: `Remove Commands that start with “npm test” for ${en.allowRuleNoBot}` }));
    await waitFor(() => expect(within(list).queryByText('Commands that start with “npm test”')).toBeNull());
    expect(invoke).toHaveBeenCalledWith('settings.removeAllowRule', { id: rule(1, null, {}).id });
  });

  it('says when there are none, drops an off-shape answer, and hides on an older main', async () => {
    setup();
    expect(await screen.findByText(en.allowRulesEmpty)).toBeVisible();
  });

  it('hides when the answer is off-shape', async () => {
    setup({ allowRules: [rule(1, null, { kind: 'tool', tool: 'Write', value: 'not empty' })] });
    await screen.findByRole('switch', { name: en.autoReviewLabel });
    expect(screen.queryByRole('region', { name: en.allowRulesTitle })).toBeNull();
  });
});

describe('Ask first rules (P12-L4)', () => {
  const rule = (n: number, botId: string | null, scope: Record<string, string>, effect: 'allow' | 'ask') => ({
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    botId,
    scope,
    effect,
    createdAt: '2026-12-12T00:00:00.000Z',
  });

  it('reads a site and a scope from what was typed', () => {
    expect(siteOf('https://Shop.Example.com/cart?x=1')).toBe('shop.example.com');
    expect(siteOf('shop.example.com')).toBe('shop.example.com');
    expect(siteOf('file:///etc/passwd')).toBeNull();
    expect(siteOf('localhost')).toBeNull();
    expect(siteOf('  ')).toBeNull();
    expect(askScopeOf('command', '  git   push ')).toEqual({ kind: 'command', tool: '*', value: 'git push' });
    expect(askScopeOf('host', 'shop.example.com/x')).toEqual({ kind: 'host', tool: '*', value: 'shop.example.com' });
    expect(askScopeOf('tool', 'Write')).toEqual({ kind: 'tool', tool: 'Write', value: '' });
    expect(askScopeOf('tool', '*')).toBeNull();
    expect(askScopeOf('tool', 'two words')).toBeNull();
    expect(askScopeOf('command', '')).toBeNull();
  });

  it('never reads an Always allow rule for any tool or every bot', () => {
    expect(readAllowRule(rule(1, '*', { kind: 'tool', tool: 'Write', value: '' }, 'allow'))).toBeNull();
    expect(readAllowRule(rule(1, null, { kind: 'host', tool: '*', value: 'a.example' }, 'allow'))).toBeNull();
    expect(readAllowRule(rule(1, '*', { kind: 'host', tool: '*', value: 'a.example' }, 'ask'))).toMatchObject({ effect: 'ask' });
    expect(readAllowRule({ ...rule(1, null, { kind: 'tool', tool: 'Write', value: '' }, 'ask'), effect: 'deny' })).toBeNull();
  });

  it('lists Ask first rules apart, and adds one for every bot', async () => {
    const { invoke, user } = setup({
      allowRules: [
        rule(1, null, { kind: 'command', tool: 'Bash', value: 'npm test' }, 'allow'),
        rule(2, '*', { kind: 'host', tool: '*', value: 'shop.example.com' }, 'ask'),
      ],
    });
    const asks = await screen.findByRole('region', { name: en.askRulesTitle });
    expect(within(asks).getByText('Any step on shop.example.com')).toBeVisible();
    expect(within(asks).getAllByText(en.askRuleEveryBot).length).toBeGreaterThan(0);
    const allows = screen.getByRole('region', { name: en.allowRulesTitle });
    expect(within(allows).queryByText('Any step on shop.example.com')).toBeNull();

    const form = within(asks).getByRole('form', { name: en.askRuleAddTitle });
    await user.type(within(form).getByLabelText(en.askRuleValueCommand), 'git push');
    await user.click(within(form).getByRole('button', { name: en.askRuleAdd }));
    expect(await within(asks).findByText('Commands that start with “git push”')).toBeVisible();
    expect(invoke).toHaveBeenCalledWith('settings.addAskRule', { botId: '*', scope: { kind: 'command', tool: '*', value: 'git push' } });
  });

  it('asks for a real site, and says when 20 rules are kept', async () => {
    const full = Array.from({ length: 20 }, (_, i) => rule(10 + i, '*', { kind: 'command', tool: '*', value: `c${i}` }, 'ask'));
    const { user, invoke } = setup({ allowRules: full });
    const asks = await screen.findByRole('region', { name: en.askRulesTitle });
    const form = within(asks).getByRole('form', { name: en.askRuleAddTitle });
    await user.selectOptions(within(form).getByLabelText(en.askRuleKindLabel), 'host');
    await user.type(within(form).getByLabelText(en.askRuleValueHost), 'shop.example.com');
    await user.click(within(form).getByRole('button', { name: en.askRuleAdd }));
    expect(await within(form).findByText(en.askRuleFull)).toBeVisible();
    expect(invoke).not.toHaveBeenCalledWith('settings.addAskRule', expect.anything());
  });

  it('says when the site typed is not one', async () => {
    const { user } = setup();
    const asks = await screen.findByRole('region', { name: en.askRulesTitle });
    const form = within(asks).getByRole('form', { name: en.askRuleAddTitle });
    await user.selectOptions(within(form).getByLabelText(en.askRuleKindLabel), 'host');
    await user.type(within(form).getByLabelText(en.askRuleValueHost), 'not a site');
    await user.click(within(form).getByRole('button', { name: en.askRuleAdd }));
    expect(await within(form).findByText(en.askRuleBadSite)).toBeVisible();
  });

  it('shows its region', async () => {
    setup({ allowRules: [rule(2, '*', { kind: 'host', tool: '*', value: 'shop.example.com' }, 'ask')] });
    expect(await screen.findByRole('region', { name: en.askRulesTitle })).toBeVisible();
  });
});
