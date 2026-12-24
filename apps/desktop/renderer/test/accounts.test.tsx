import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AccountChatView, AccountView, BridgeChannel, MajarraBridge } from '../src/bridge';
import { AccountsSection } from '../src/accounts/AccountsSection';
import { ModelApisSection } from '../src/settings/ModelApisSection';
import { AccountSwitchNotice } from '../src/accounts/AccountSwitchNotice';
import { listAccounts, readAccount, readAccountChat } from '../src/accounts/api';
import { SAMPLE_ACCOUNTS, createMockBridge } from '../src/mockBridge';
import en from '../src/i18n/en.json';

// Accounts and handover (owner, 2026-12-17): the Accounts settings and the chat's switch notice.
const fill = (template: string, values: Record<string, string>) => template.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? '');

function spy(options: Parameters<typeof createMockBridge>[0] = {}) {
  const mock = createMockBridge(options);
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  return { bridge, invoke };
}

function renderSection(bridge: MajarraBridge) {
  render(
    <main>
        <AccountsSection bridge={bridge} />
      </main>,
  );
  return userEvent.setup();
}

/** Opens a row's menu and presses one of its items. A subscription's menu has a name of its own, apart from its account's. */
async function fromMenu(user: ReturnType<typeof userEvent.setup>, row: HTMLElement, name: string, item: string) {
  await user.click(within(row).getByRole('button', { name: fill(row.dataset.subscription === undefined ? en.moreFor : en.subsMenuFor, { name }) }));
  await user.click(within(row).getByRole('menuitem', { name: item }));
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
  it('shows each account as a row with its plan, meter and limit, in order', async () => {
    const { bridge } = spy();
    renderSection(bridge);
    expect(await screen.findByRole('heading', { name: en.accTitle })).toBeInTheDocument();
    const list = screen.getByRole('list', { name: en.accListLabel });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(within(items[0] as HTMLElement).getByText('Claude Max')).toBeInTheDocument();
    expect(within(items[0] as HTMLElement).getByText(en.accKindClaudePlan, { exact: false })).toBeInTheDocument();
    const meter = within(items[0] as HTMLElement).getByRole('meter', { name: fill(en.accMeterLabel, { name: 'Claude Max' }) });
    expect(meter).toHaveAttribute('aria-valuenow', '62');
    expect(within(items[2] as HTMLElement).getByText(fill(en.accUsageSpend, { spent: '$20.00', cap: '$50.00', percent: '40' }))).toBeInTheDocument();
    expect(within(items[0] as HTMLElement).getByText(fill(en.accSwitchesAt, { percent: '90' }))).toBeVisible();
    // The limits are behind one button, so a row stays a row.
    expect(within(items[0] as HTMLElement).queryByRole('slider')).toBeNull();
    fireEvent.click(within(items[0] as HTMLElement).getByRole('button', { name: fill(en.accLimitsNamed, { name: 'Claude Max' }) }));
    expect(within(items[0] as HTMLElement).getByRole('slider', { name: fill(en.accSwitchAt, { percent: '90' }) })).toHaveValue('90');
    expect(screen.getByRole('switch', { name: en.accSameCompany })).not.toBeChecked();
    expect(screen.getByText(en.accSameCompanyWarning)).toBeInTheDocument();
  });

  it('moves a row from its menu and saves the order; drag and drop does the same', async () => {
    const { bridge, invoke } = spy();
    const user = renderSection(bridge);
    await screen.findByRole('list', { name: en.accListLabel });
    await fromMenu(user, cards()[0] as HTMLElement, 'Claude Max', en.accMoveDown);
    await waitFor(() => expect(cards().map((c) => within(c).getByRole('meter').getAttribute('aria-label'))).toEqual(['Usage of Codex Pro', 'Usage of Claude Max', 'Usage of OpenAI key']));
    const [id1, id2, id3] = SAMPLE_ACCOUNTS.map((a) => a.accountId);
    expect(invoke).toHaveBeenCalledWith('accounts.reorder', { accountIds: [id2, id1, id3] });
    expect(await screen.findByText(en.accOrderSaved)).toBeInTheDocument();
    // The keyboard stays with the row that moved.
    expect(within(cards()[1] as HTMLElement).getByRole('button', { name: 'More for Claude Max' })).toHaveFocus();
    // Drag the last row onto the first.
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
    await fromMenu(user, cards()[2] as HTMLElement, 'OpenAI key', en.accMoveUp);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('accounts.reorder', expect.objectContaining({ botId: bot.value })));
    await user.click(await screen.findByRole('button', { name: en.accUseSharedOrder }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('accounts.reorder', { accountIds: [], botId: bot.value }));
  });

  it('saves a limit from the slider, and a USD cap for a key', async () => {
    const { bridge, invoke } = spy();
    const user = renderSection(bridge);
    await screen.findByRole('list', { name: en.accListLabel });
    await user.click(screen.getByRole('button', { name: fill(en.accLimitsNamed, { name: 'Claude Max' }) }));
    const slider = within(cards()[0] as HTMLElement).getByRole('slider');
    fireEvent.change(slider, { target: { value: '80' } });
    fireEvent.blur(slider);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('accounts.update', { accountId: SAMPLE_ACCOUNTS[0]?.accountId, limitPercent: 80 }));
    expect(await screen.findByText(fill(en.accLimitSaved, { name: 'Claude Max', percent: '80' }))).toBeInTheDocument();
    // Money only for a key: a plan's limits show no dollar field.
    expect(within(cards()[0] as HTMLElement).queryByRole('textbox')).toBeNull();
    await user.click(screen.getByRole('button', { name: fill(en.accLimitsNamed, { name: 'OpenAI key' }) }));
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
    await fromMenu(user, cards()[0] as HTMLElement, 'Claude 2', en.accSignIn);
    expect(await screen.findByText(fill(en.accSignInOpened, { name: 'Claude 2' }))).toBeInTheDocument();
  });

  it('adds a model API key by provider, removes an account after a confirm, and flips the two switches', async () => {
    const { bridge, invoke } = spy();
    const user = renderSection(bridge);
    await screen.findByRole('list', { name: en.accListLabel });
    await user.click(screen.getByText(en.accAdd));
    await user.selectOptions(screen.getByRole('combobox', { name: en.accAddKind }), 'api_key');
    await user.selectOptions(screen.getByRole('combobox', { name: en.accAddEngine }), 'mistral');
    await user.click(screen.getByRole('button', { name: en.accAddButton }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('accounts.add', { kind: 'api_key', engine: 'mistral', label: 'Mistral API' }));
    const first = within(screen.getByRole('list', { name: en.accListLabel })).getAllByRole('listitem')[0] as HTMLElement;
    await fromMenu(user, first, 'Claude Max', en.accRemove);
    // Esc keeps it, and the row's menu has the focus again.
    expect(within(first).getByRole('button', { name: fill(en.accRemoveConfirm, { name: 'Claude Max' }) })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(within(first).queryByRole('button', { name: fill(en.accRemoveConfirm, { name: 'Claude Max' }) })).toBeNull();
    expect(within(first).getByRole('button', { name: 'More for Claude Max' })).toHaveFocus();
    await fromMenu(user, first, 'Claude Max', en.accRemove);
    await user.click(within(first).getByRole('button', { name: fill(en.accRemoveConfirm, { name: 'Claude Max' }) }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('accounts.remove', { accountId: SAMPLE_ACCOUNTS[0]?.accountId }));
    await user.click(screen.getByRole('switch', { name: en.accSameCompany }));
    await waitFor(() => expect(screen.getByRole('switch', { name: en.accSameCompany })).toBeChecked());
    await user.click(screen.getByRole('switch', { name: en.accAskBefore }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('accounts.setSettings', { askBeforeSwitch: true }));
  });

  it('offers Sign in again on the row itself when a sign-in ended, and marks a limit reached', async () => {
    const [first, second] = SAMPLE_ACCOUNTS as unknown as [AccountView, AccountView];
    const { bridge, invoke } = spy({ accounts: [{ ...first, needsSignIn: true, usage: { ...first.usage, percent: 95 } }, second] });
    const user = renderSection(bridge);
    await screen.findByRole('list', { name: en.accListLabel });
    const row = cards()[0] as HTMLElement;
    expect(within(row).getByRole('meter')).toHaveAttribute('data-near', 'true');
    expect(within(cards()[1] as HTMLElement).getByRole('meter')).not.toHaveAttribute('data-near');
    const again = within(row).getByRole('button', { name: `${en.accNeedsSignIn}, Claude Max` });
    await user.click(again);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('accounts.signIn', { accountId: first.accountId }));
    // Its limits are still there, in the menu.
    await fromMenu(user, row, 'Claude Max', en.accLimits);
    expect(within(row).getByRole('slider')).toBeVisible();
  });

  it('says a key was refused, keeps its limits in place and leads to where the key is pasted', async () => {
    const [first, , key] = SAMPLE_ACCOUNTS as unknown as [AccountView, AccountView, AccountView];
    const { bridge, invoke } = spy({ accounts: [first, { ...key, needsSignIn: true }] });
    render(
      <main>
        <AccountsSection bridge={bridge} />
        <ModelApisSection bridge={bridge} />
      </main>,
    );
    const user = userEvent.setup();
    await screen.findByRole('list', { name: en.accListLabel });
    await waitFor(() => expect(document.querySelector('[data-model-api="openai"]')).not.toBeNull());
    const row = cards()[1] as HTMLElement;
    expect(within(row).getByText(en.accKeyRefused)).toHaveAttribute('data-tone', 'needs-you');
    expect(within(row).getByText(en.accKeyRefusedHow)).toBeVisible();
    // There is no sign-in to open for a key.
    expect(within(row).queryByRole('button', { name: new RegExp(en.accNeedsSignIn) })).toBeNull();
    expect(within(row).getByRole('button', { name: fill(en.accLimitsNamed, { name: key.label }) })).toBeVisible();
    await user.click(within(row).getByRole('button', { name: `${en.accGoToKey}, ${key.label}` }));
    const openai = document.querySelector<HTMLElement>('[data-model-api="openai"]') as HTMLElement;
    expect(within(openai).getByRole('button', { name: en.modelApiPasteKey })).toHaveFocus();
    expect(openai.closest('details')).toHaveAttribute('open');
    expect(invoke).not.toHaveBeenCalledWith('accounts.signIn', expect.anything());
  });

  it('draws no meter where nothing was reported, only the sentence', async () => {
    const [first] = SAMPLE_ACCOUNTS as unknown as [AccountView];
    renderSection(spy({ accounts: [{ ...first, usage: { ...first.usage, percent: null } }] }).bridge);
    await screen.findByRole('list', { name: en.accListLabel });
    const row = cards()[0] as HTMLElement;
    expect(within(row).queryByRole('meter')).toBeNull();
    expect(row.querySelector('.account-bar')).toBeNull();
    expect(within(row).getByText(en.accUsageNoReport)).toBeVisible();
  });

  it('names the two menus of one plan apart', async () => {
    renderSection(spy().bridge);
    await screen.findByRole('list', { name: en.accListLabel });
    for (const name of ['Claude Max', 'Codex Pro']) {
      expect(screen.getByRole('button', { name: fill(en.moreFor, { name }) })).toBeVisible();
      expect(screen.getByRole('button', { name: fill(en.subsMenuFor, { name }) })).toBeVisible();
    }
  });

  it('keeps the list on screen while another bot order loads, without checking the sign-ins again', async () => {
    const { bridge, invoke } = spy();
    const user = renderSection(bridge);
    const scope = await screen.findByRole('combobox', { name: en.accOrderFor });
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('accounts.checkSignIn', {}));
    await user.selectOptions(scope, (within(scope).getAllByRole('option')[1] as HTMLOptionElement).value);
    expect(cards()).toHaveLength(3);
    await waitFor(() => expect(screen.getByRole('list', { name: en.accListLabel })).not.toHaveAttribute('aria-busy'));
    expect(invoke.mock.calls.filter(([channel]) => channel === 'accounts.checkSignIn')).toHaveLength(1);
  });

  it('has no middle dots, bullets or cards: quiet rows only', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/accounts.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css.match(/\.account-card \{([^}]*)\}/)?.[1]).not.toMatch(/background|border|shadow/);
    render(<AccountsSection bridge={createMockBridge()} />);
    expect(document.body.textContent).not.toMatch(/\u00b7|\u22ee/);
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

  function renderNotice(view: AccountChatView, now = NOW) {
    const { bridge, invoke } = spy({ accountChats: { [THREAD]: view } });
    render(
      <AccountSwitchNotice bridge={bridge} threadId={THREAD} running={false} now={() => now} />,
    );
    return { invoke, user: userEvent.setup() };
  }

  it('says which account the chat moved to and opens HANDOVER.md', async () => {
    const { invoke, user } = renderNotice(switched);
    expect(await screen.findByText(fill(en.accSwitched, { from: 'Claude Max', percent: '90', to: 'Codex Pro' }))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.accOpenHandover }));
    expect(invoke).toHaveBeenCalledWith('accounts.openHandover', { threadId: THREAD });
    await user.click(screen.getByRole('button', { name: en.accGotIt }));
    expect(screen.queryByText(fill(en.accSwitched, { from: 'Claude Max', percent: '90', to: 'Codex Pro' }))).toBeNull();
  });

  it('leaves an old switch out', async () => {
    const { invoke } = renderNotice(switched, NOW + 24 * 3_600_000);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('accounts.chat', { threadId: THREAD }));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('asks before switching: Switch now moves the chat and shows the news', async () => {
    const { invoke, user } = renderNotice({ account: { label: 'Claude Max', kind: 'claude_plan' }, switches: [], ask: { fromLabel: 'Claude Max', toLabel: 'Codex Pro', percent: 92 } }, Date.now());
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
    expect(subs().map((li) => li.dataset.subscription)).toEqual(['claude_plan', 'codex_plan', 'copilot', 'google_plan', 'grok_plan', 'cursor_plan', 'devin']);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('accounts.checkSignIn', {}));
    await waitFor(() => expect(within(row('claude_plan')).getByText(en.subsSignedIn)).toBeInTheDocument());
    expect(within(row('google_plan')).getByText(en.subsNotAdded)).toBeInTheDocument();
    expect(within(row('google_plan')).getByText(en.subsTermsAntigravity)).toBeInTheDocument();
    expect(within(row('cursor_plan')).getByText(en.subsTermsCursor)).toBeInTheDocument();
    expect(within(row('claude_plan')).queryByRole('button', { name: `${en.accSignIn}, Claude Code` })).toBeNull();
  });

  it('Sign in on a provider with no account adds it and runs its own sign-in; Check again asks for that account only', async () => {
    const { bridge, invoke } = spy();
    const user = renderSection(bridge);
    await screen.findByRole('heading', { name: en.subsTitle });
    await user.click(within(row('google_plan')).getByRole('button', { name: `${en.accSignIn}, Google Antigravity` }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('accounts.add', { kind: 'google_plan', engine: 'antigravity', label: 'Google Antigravity' }));
    expect(await screen.findByText(fill(en.subsSignInStarted, { name: 'Google Antigravity' }))).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith('accounts.signIn', { accountId: expect.any(String) });
    await fromMenu(user, row('codex_plan'), 'Codex Pro', en.subsCheckAgain);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('accounts.checkSignIn', { accountId: SAMPLE_ACCOUNTS[1]?.accountId }));
  });

  it('says what to do when a tool is missing or signed out', async () => {
    const [first, second] = SAMPLE_ACCOUNTS as unknown as [AccountView, AccountView];
    const mock = createMockBridge();
    const invoke = vi.fn(async (channel: BridgeChannel, payload: unknown) =>
      channel === 'accounts.checkSignIn'
        ? {
            ok: true,
            data: {
              results: [
                { accountId: first.accountId, state: 'signed_out' },
                { accountId: second.accountId, state: 'not_installed' },
              ],
            },
          }
        : mock.invoke(channel, payload as never),
    );
    renderSection({ channels: mock.channels, invoke: invoke as unknown as MajarraBridge['invoke'] });
    await screen.findByRole('heading', { name: en.subsTitle });
    expect(await within(row('claude_plan')).findByRole('button', { name: `${en.accSignIn}, Claude Code` })).toBeEnabled();
    expect(within(row('claude_plan')).getByText(en.subsSignedOut)).toHaveAttribute('data-tone', 'needs-you');
    expect(within(row('codex_plan')).getByText(en.subsNotInstalled)).toBeVisible();
    expect(within(row('codex_plan')).getByRole('button', { name: `${en.modelInstall}, Codex` })).toBeEnabled();
  });

  it('a tool that is not on this PC is installed from its row before there is an account for it', async () => {
    const user = renderSection(createMockBridge());
    await screen.findByRole('heading', { name: en.subsTitle });
    await user.click(await within(row('grok_plan')).findByRole('button', { name: `${en.modelInstall}, Grok Build` }));
    expect(await within(await screen.findByRole('dialog')).findByText(/x\.ai/, { selector: 'code' })).toBeVisible();
  });

  it('connects Devin with a copied token, adds its account once, and never shows a sign-in for it', async () => {
    const { bridge, invoke } = spy({ devinClipboard: 'cog_abcdefghijklmnopqrstuvwxyz012345' });
    const user = renderSection(bridge);
    const paste = await screen.findByRole('button', { name: `${en.devinPasteToken}, Devin` });
    expect(within(row('devin')).getByText(en.subsNotAdded)).toBeInTheDocument();
    // Who bills, where it runs and what happens to the clipboard are said before the paste.
    expect(within(row('devin')).getByText(en.subsDevinCost)).toBeInTheDocument();
    expect(within(row('devin')).getByText(en.subsDevinHow)).toBeInTheDocument();
    expect(within(row('devin')).getByText(en.subsDevinVault)).toBeInTheDocument();
    expect(within(row('devin')).queryByText(en.accSignIn)).toBeNull();
    await user.click(paste);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('accounts.add', { kind: 'devin', engine: 'devin', label: 'Devin' }));
    expect(await screen.findByText(en.devinTokenSaved)).toBeInTheDocument();
    expect(within(row('devin')).getByText(en.subsTermsChatOnly)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('cog_abc');
    await fromMenu(user, row('devin'), 'Devin', en.subsCheckAgain);
    expect(await within(row('devin')).findByText(en.devinHealthReady)).toBeInTheDocument();
    await fromMenu(user, row('devin'), 'Devin', en.devinRemoveToken);
    expect(await within(row('devin')).findByText(en.subsNotAdded)).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith('devin.forget', {});
  });

  it('says why a pasted Devin token was refused, and asks for a new one when Devin refuses it', async () => {
    const { bridge, invoke } = spy({ devinClipboard: 'hello', devinHasKey: true, devinHealth: 'key_refused' });
    const user = renderSection(bridge);
    expect(await screen.findByText(en.devinTokenSavedState)).toBeInTheDocument();
    await fromMenu(user, row('devin'), 'Devin', en.subsCheckAgain);
    expect(await within(row('devin')).findByText(en.devinHealthKeyRefused)).toBeInTheDocument();
    await user.click(within(row('devin')).getByRole('button', { name: `${en.devinPasteToken}, Devin` }));
    expect(await screen.findByText(en.devinErrKeyShape)).toBeInTheDocument();
    expect(invoke).not.toHaveBeenCalledWith('accounts.add', expect.anything());
  });

  it('introduces the list of subscriptions', async () => {
    const { bridge } = spy();
    renderSection(bridge);
    expect(await screen.findByRole('heading', { name: en.subsTitle })).toBeInTheDocument();
    expect(screen.getByText(en.subsIntro)).toBeInTheDocument();
  });
});
