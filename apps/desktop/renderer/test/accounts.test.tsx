import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AccountChatView, BridgeChannel, MajarraBridge } from '../src/bridge';
import { AccountsSection } from '../src/accounts/AccountsSection';
import { AccountSwitchNotice } from '../src/accounts/AccountSwitchNotice';
import { listAccounts, readAccount, readAccountChat } from '../src/accounts/api';
import { I18nProvider, type Locale } from '../src/i18n';
import { SAMPLE_ACCOUNTS, createMockBridge } from '../src/mockBridge';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';

// Accounts and handover (owner, 2026-12-17): the Accounts settings and the chat's switch notice.

const WORDS = { ar, en } as const;
const fill = (template: string, values: Record<string, string>) => template.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? '');

function spy(options: Parameters<typeof createMockBridge>[0] = {}) {
  const mock = createMockBridge(options);
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  return { bridge, invoke };
}

function renderSection(bridge: MajarraBridge, locale: Locale = 'en') {
  render(
    <I18nProvider locale={locale}>
      <main>
        <AccountsSection bridge={bridge} />
      </main>
    </I18nProvider>,
  );
  return userEvent.setup();
}

const cards = () => within(screen.getByRole('list', { name: en.accListLabel })).getAllByRole('listitem');

describe('accounts readers', () => {
  it('read every field, refuse anything extra-shaped, and never throw', async () => {
    expect(readAccount(SAMPLE_ACCOUNTS[0])).toEqual(SAMPLE_ACCOUNTS[0]);
    expect(readAccount({ ...SAMPLE_ACCOUNTS[0], kind: 'wallet' })).toBeNull();
    expect(readAccount({ ...SAMPLE_ACCOUNTS[0], usage: { percent: 'lots' } })).toBeNull();
    const broken = { channels: ['accounts.list', 'accounts.chat'], invoke: vi.fn(async () => Promise.reject(new Error('gone'))) } as unknown as MajarraBridge;
    expect(await listAccounts(broken)).toEqual({ ok: false, code: 'UNAVAILABLE' });
    expect(await readAccountChat({ channels: [], invoke: vi.fn() } as unknown as MajarraBridge, 't')).toEqual({ ok: false, code: 'NOT_IMPLEMENTED' });
  });
});

describe('Accounts section', () => {
  for (const locale of ['en', 'ar'] as const) {
    it(`shows each account as a card with its plan, meter and limit, in order (${locale})`, async () => {
      const t = WORDS[locale];
      const { bridge } = spy();
      renderSection(bridge, locale);
      expect(await screen.findByRole('heading', { name: t.accTitle })).toBeInTheDocument();
      const list = screen.getByRole('list', { name: t.accListLabel });
      const items = within(list).getAllByRole('listitem');
      expect(items).toHaveLength(3);
      expect(within(items[0] as HTMLElement).getByText('Claude Max')).toBeInTheDocument();
      expect(within(items[0] as HTMLElement).getByText(t.accKindClaudePlan, { exact: false })).toBeInTheDocument();
      const meter = within(items[0] as HTMLElement).getByRole('meter', { name: fill(t.accMeterLabel, { name: 'Claude Max' }) });
      expect(meter).toHaveAttribute('aria-valuenow', '62');
      expect(within(items[2] as HTMLElement).getByText(fill(t.accUsageSpend, { spent: '$20.00', cap: '$50.00', percent: '40' }))).toBeInTheDocument();
      expect(within(items[0] as HTMLElement).getByRole('slider', { name: fill(t.accSwitchAt, { percent: '90' }) })).toHaveValue('90');
      expect(screen.getByRole('switch', { name: t.accSameCompany })).not.toBeChecked();
      expect(screen.getByText(t.accSameCompanyWarning)).toBeInTheDocument();
    });
  }

  it('moves a card with its buttons and saves the order; drag and drop does the same', async () => {
    const { bridge, invoke } = spy();
    const user = renderSection(bridge);
    await screen.findByRole('list', { name: en.accListLabel });
    await user.click(screen.getByRole('button', { name: fill(en.accMoveDownNamed, { name: 'Claude Max' }) }));
    await waitFor(() => expect(cards().map((c) => within(c).getByRole('meter').getAttribute('aria-label'))).toEqual(['Usage of Codex Pro', 'Usage of Claude Max', 'Usage of OpenAI key']));
    const [id1, id2, id3] = SAMPLE_ACCOUNTS.map((a) => a.accountId);
    expect(invoke).toHaveBeenCalledWith('accounts.reorder', { accountIds: [id2, id1, id3] });
    expect(await screen.findByText(en.accOrderSaved)).toBeInTheDocument();
    // Drag the last card onto the first.
    const grip = within(cards()[2] as HTMLElement).getByRole('img', { name: fill(en.accDragHandle, { name: 'OpenAI key' }) });
    const data = new Map<string, string>();
    const dataTransfer = { setData: (k: string, v: string) => data.set(k, v), getData: (k: string) => data.get(k) ?? '', effectAllowed: '', dropEffect: '' };
    fireEvent.dragStart(grip, { dataTransfer });
    fireEvent.dragOver(cards()[0] as HTMLElement, { dataTransfer });
    fireEvent.drop(cards()[0] as HTMLElement, { dataTransfer });
    await waitFor(() => expect(invoke).toHaveBeenLastCalledWith('accounts.reorder', { accountIds: [id3, id2, id1] }));
  });

  it('keeps a bot order of its own, and puts it back on the shared order', async () => {
    const { bridge, invoke } = spy();
    const user = renderSection(bridge);
    const scope = await screen.findByRole('combobox', { name: en.accOrderFor });
    const bot = within(scope).getAllByRole('option')[1] as HTMLOptionElement;
    await user.selectOptions(scope, bot.value);
    expect(await screen.findByText(fill(en.accFollowsShared, { bot: bot.textContent ?? '' }))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: fill(en.accMoveUpNamed, { name: 'OpenAI key' }) }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('accounts.reorder', expect.objectContaining({ botId: bot.value })));
    await user.click(await screen.findByRole('button', { name: en.accUseSharedOrder }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('accounts.reorder', { accountIds: [], botId: bot.value }));
  });

  it('saves a limit from the slider, and a USD cap for a key', async () => {
    const { bridge, invoke } = spy();
    const user = renderSection(bridge);
    await screen.findByRole('list', { name: en.accListLabel });
    const slider = within(cards()[0] as HTMLElement).getByRole('slider');
    fireEvent.change(slider, { target: { value: '80' } });
    fireEvent.blur(slider);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('accounts.update', { accountId: SAMPLE_ACCOUNTS[0]?.accountId, limitPercent: 80 }));
    expect(await screen.findByText(fill(en.accLimitSaved, { name: 'Claude Max', percent: '80' }))).toBeInTheDocument();
    const cap = within(cards()[2] as HTMLElement).getByRole('textbox', { name: en.accCapUsd });
    await user.clear(cap);
    await user.type(cap, '75');
    await user.click(within(cards()[2] as HTMLElement).getByRole('button', { name: en.accSaveCap }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('accounts.update', { accountId: SAMPLE_ACCOUNTS[2]?.accountId, capUsd: 75 }));
  });

  it('adds a second Claude plan with its own sign-in, and its sign-in opens a terminal', async () => {
    const { bridge, invoke } = spy({ accounts: [] });
    const user = renderSection(bridge);
    expect(await screen.findByText(en.accEmpty)).toBeInTheDocument();
    await user.click(screen.getByText(en.accAdd));
    await user.type(screen.getByRole('textbox', { name: en.accAddName }), 'Claude 2');
    await user.click(screen.getByRole('checkbox', { name: en.accAddOwnProfile }));
    await user.click(screen.getByRole('button', { name: en.accAddButton }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('accounts.add', { kind: 'claude_plan', engine: 'claude', label: 'Claude 2', ownProfile: true }));
    expect(await screen.findByText(fill(en.accAddedSignIn, { name: 'Claude 2' }))).toBeInTheDocument();
    await screen.findByRole('list', { name: en.accListLabel });
    expect(within(cards()[0] as HTMLElement).getByText(en.accOwnSignIn)).toBeInTheDocument();
    await user.click(within(cards()[0] as HTMLElement).getByRole('button', { name: en.accSignIn }));
    expect(await screen.findByText(fill(en.accSignInOpened, { name: 'Claude 2' }))).toBeInTheDocument();
  });

  it('adds a model API key by provider, removes an account after a confirm, and flips the two switches', async () => {
    const { bridge, invoke } = spy();
    const user = renderSection(bridge, 'ar');
    await screen.findByRole('list', { name: ar.accListLabel });
    await user.click(screen.getByText(ar.accAdd));
    await user.selectOptions(screen.getByRole('combobox', { name: ar.accAddKind }), 'api_key');
    await user.selectOptions(screen.getByRole('combobox', { name: ar.accAddEngine }), 'mistral');
    await user.click(screen.getByRole('button', { name: ar.accAddButton }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('accounts.add', { kind: 'api_key', engine: 'mistral', label: 'Mistral API' }));
    const first = within(screen.getByRole('list', { name: ar.accListLabel })).getAllByRole('listitem')[0] as HTMLElement;
    await user.click(within(first).getByRole('button', { name: ar.accRemove }));
    await user.click(within(first).getByRole('button', { name: fill(ar.accRemoveConfirm, { name: 'Claude Max' }) }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('accounts.remove', { accountId: SAMPLE_ACCOUNTS[0]?.accountId }));
    await user.click(screen.getByRole('switch', { name: ar.accSameCompany }));
    await waitFor(() => expect(screen.getByRole('switch', { name: ar.accSameCompany })).toBeChecked());
    await user.click(screen.getByRole('switch', { name: ar.accAskBefore }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('accounts.setSettings', { askBeforeSwitch: true }));
  });
});

describe('Chat switch notice', () => {
  const THREAD = '11111111-1111-4111-8111-111111111111';
  const NOW = Date.parse('2026-12-17T12:00:00.000Z');
  const switched: AccountChatView = {
    account: { label: 'Codex Pro', kind: 'codex_plan' },
    ask: null,
    switches: [{ switchId: 's1', fromLabel: 'Claude Max', toLabel: 'Codex Pro', percent: 90, handover: true, at: '2026-12-17T11:00:00.000Z' }],
  };

  function renderNotice(view: AccountChatView, locale: Locale = 'en', now = NOW) {
    const { bridge, invoke } = spy({ accountChats: { [THREAD]: view } });
    render(
      <I18nProvider locale={locale}>
        <AccountSwitchNotice bridge={bridge} threadId={THREAD} running={false} now={() => now} />
      </I18nProvider>,
    );
    return { invoke, user: userEvent.setup() };
  }

  for (const locale of ['en', 'ar'] as const) {
    it(`says which account the chat moved to and opens HANDOVER.md (${locale})`, async () => {
      const t = WORDS[locale];
      const { invoke, user } = renderNotice(switched, locale);
      expect(await screen.findByText(fill(t.accSwitched, { from: 'Claude Max', percent: '90', to: 'Codex Pro' }))).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: t.accOpenHandover }));
      expect(invoke).toHaveBeenCalledWith('accounts.openHandover', { threadId: THREAD });
      await user.click(screen.getByRole('button', { name: t.accGotIt }));
      expect(screen.queryByText(fill(t.accSwitched, { from: 'Claude Max', percent: '90', to: 'Codex Pro' }))).toBeNull();
    });
  }

  it('leaves an old switch out', async () => {
    const { invoke } = renderNotice(switched, 'en', NOW + 24 * 3_600_000);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('accounts.chat', { threadId: THREAD }));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('asks before switching: Switch now moves the chat and shows the news', async () => {
    const { invoke, user } = renderNotice({ account: { label: 'Claude Max', kind: 'claude_plan' }, switches: [], ask: { fromLabel: 'Claude Max', toLabel: 'Codex Pro', percent: 92 } }, 'en', Date.now());
    expect(await screen.findByText(fill(en.accAskSwitch, { from: 'Claude Max', percent: '92', to: 'Codex Pro' }))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: fill(en.accSwitchNow, { to: 'Codex Pro' }) }));
    expect(invoke).toHaveBeenCalledWith('accounts.answerSwitch', { threadId: THREAD, switchNow: true });
    expect(await screen.findByText(fill(en.accSwitched, { from: 'Claude Max', percent: '92', to: 'Codex Pro' }))).toBeInTheDocument();
  });
});

describe('Subscriptions (owner, 2026-12-19)', () => {
  const subs = () => within(screen.getByRole('list', { name: en.subsListLabel })).getAllByRole('listitem');
  const row = (kind: string) => subs().find((li) => li.dataset.subscription === kind) as HTMLElement;

  it('lists every subscription first, checks whether each is signed in, and shows what its terms allow', async () => {
    const { bridge, invoke } = spy();
    renderSection(bridge);
    expect(await screen.findByRole('heading', { name: en.subsTitle })).toBeInTheDocument();
    expect(subs().map((li) => li.dataset.subscription)).toEqual(['claude_plan', 'codex_plan', 'copilot', 'google_plan', 'grok_plan', 'cursor_plan']);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('accounts.checkSignIn', {}));
    await waitFor(() => expect(within(row('claude_plan')).getByText(en.subsSignedIn)).toBeInTheDocument());
    expect(within(row('google_plan')).getByText(en.subsNotAdded)).toBeInTheDocument();
    expect(within(row('google_plan')).getByText(en.subsTermsAntigravity)).toBeInTheDocument();
    expect(within(row('cursor_plan')).getByText(en.subsTermsCursor)).toBeInTheDocument();
    expect(within(row('claude_plan')).queryByRole('button', { name: fill(en.subsSignInNamed, { name: 'Claude Code' }) })).toBeNull();
  });

  it('Sign in on a provider with no account adds it and runs its own sign-in; Check again asks for that account only', async () => {
    const { bridge, invoke } = spy();
    const user = renderSection(bridge);
    await screen.findByRole('heading', { name: en.subsTitle });
    await user.click(within(row('google_plan')).getByRole('button', { name: fill(en.subsSignInNamed, { name: 'Google Antigravity' }) }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('accounts.add', { kind: 'google_plan', engine: 'antigravity', label: 'Google Antigravity' }));
    expect(await screen.findByText(fill(en.subsSignInStarted, { name: 'Google Antigravity' }))).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith('accounts.signIn', { accountId: expect.any(String) });
    await user.click(within(row('codex_plan')).getByRole('button', { name: fill(en.subsCheckAgainNamed, { name: 'Codex' }) }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('accounts.checkSignIn', { accountId: SAMPLE_ACCOUNTS[1]?.accountId }));
  });

  it('reads the Arabic copy from ar.json', async () => {
    const { bridge } = spy();
    renderSection(bridge, 'ar');
    expect(await screen.findByRole('heading', { name: ar.subsTitle })).toBeInTheDocument();
    expect(screen.getByText(ar.subsIntro)).toBeInTheDocument();
  });
});
