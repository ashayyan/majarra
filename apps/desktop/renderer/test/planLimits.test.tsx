import { describe, expect, it } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { clockTime } from '../src/i18n/clock';
import type { AccountView, MajarraBridge } from '../src/bridge';
import { createMockBridge, SAMPLE_ACCOUNTS, SAMPLE_BOTS, type MockBridgeOptions } from '../src/mockBridge';
import { formatMoment, limitLead, limitText, planLimits, windowName } from '../src/usage/limits';
import { planLine, readUsagePlan, type UsagePlanView } from '../src/usage/plans';
import { UsageScreen } from '../src/usage/UsageScreen';
import en from '../src/i18n/en.json';

/** The plans the usage screen leads with: what each tool last reported, per account. */
const NOW = new Date(2026, 11, 12, 13, 30).getTime();
const at = (h: number, m: number) => new Date(2026, 11, 12, h, m).getTime();

const codex: UsagePlanView = {
  engine: 'codex',
  usedPercent: 62.4,
  windowMins: 300,
  resetsAt: at(15, 40),
  reportedAt: at(13, 0),
  limitedAt: null,
  limitedUntil: null,
  full: false,
};
const claude: UsagePlanView = {
  engine: 'claude',
  usedPercent: 100,
  windowMins: 300,
  resetsAt: at(15, 40),
  reportedAt: at(13, 10),
  limitedAt: at(13, 10),
  limitedUntil: at(15, 40),
  full: true,
};
const copilot: UsagePlanView = {
  engine: 'copilot',
  usedPercent: null,
  windowMins: null,
  resetsAt: null,
  reportedAt: null,
  limitedAt: null,
  limitedUntil: null,
  full: false,
};

const [claudeAccount, codexAccount, keyAccount] = SAMPLE_ACCOUNTS as [AccountView, AccountView, AccountView];
const used = (account: AccountView, percent: number | null, resetsAt: number | null = null): AccountView => ({
  ...account,
  usage: { ...account.usage, percent, resetsAt },
});
const lead = (accounts: AccountView[], plans: UsagePlanView[]) => limitLead(planLimits(accounts, plans, NOW), NOW);

describe('usage.plans', () => {
  it('refuses an off-shape row, and picks the line from the fields', () => {
    expect(readUsagePlan({ ...codex, account: 'me@example.com' })).toBeNull();
    expect(readUsagePlan({ ...codex, engine: 'openai' })).toBeNull();
    expect(readUsagePlan({ ...codex, usedPercent: -3 })).toBeNull();
    expect(readUsagePlan(codex)).toEqual(codex);
    expect(planLine(claude, NOW)).toEqual({ kind: 'full', at: at(13, 10), until: at(15, 40) });
    expect(planLine(codex, NOW)).toEqual({ kind: 'window', percent: 62, window: 'fiveHour', resets: at(15, 40) });
    expect(planLine(copilot, NOW)).toEqual({ kind: 'quiet' });
  });
});

describe('planLimits', () => {
  it('lists plan accounts in the order the person set, never a key, then tools with no account', () => {
    const limits = planLimits([codexAccount, claudeAccount, keyAccount], [codex, copilot], NOW);
    expect(limits.map((l) => l.name)).toEqual(['Codex Pro', 'Claude Max', 'GitHub Copilot']);
  });

  it("takes an account's own share, and the window and reset its tool reported", () => {
    const [mine] = planLimits([used(codexAccount, 41)], [codex], NOW);
    expect(mine).toMatchObject({ percent: 41, windowMins: 300, resetsAt: at(15, 40), state: 'room' });
    // Main has no share for it yet: the tool's own report stands in.
    expect(planLimits([used(codexAccount, null)], [codex], NOW)[0]).toMatchObject({ percent: 62, state: 'room' });
  });

  it("never lends one sign-in's report to a second profile of the same tool", () => {
    const second: AccountView = { ...used(claudeAccount, null), accountId: 'a0000000-0000-4000-8000-00000000000f', label: 'Work', ownProfile: true };
    const [first, other] = planLimits([used(claudeAccount, 100), second], [claude], NOW);
    expect(first).toMatchObject({ state: 'full', resetsAt: at(15, 40) });
    expect(other).toMatchObject({ state: 'unknown', percent: null, windowMins: null });
  });

  it('is near from 80 percent, or from the limit the person set when that is lower', () => {
    const state = (percent: number, limitPercent: number) => planLimits([{ ...used(codexAccount, percent), limitPercent }], [], NOW)[0]?.state;
    expect(state(79, 90)).toBe('room');
    expect(state(80, 90)).toBe('near');
    expect(state(60, 60)).toBe('near');
    expect(state(100, 90)).toBe('full');
  });

  it('says nothing about a window that has started over since', () => {
    expect(planLimits([used(codexAccount, 90, at(12, 0))], [], NOW)[0]).toMatchObject({ state: 'unknown', percent: null, resetsAt: null });
  });

  it('puts a signed out account before anything it last reported', () => {
    const [mine] = planLimits([{ ...used(claudeAccount, 40), needsSignIn: true }], [], NOW);
    expect(mine?.state).toBe('signedOut');
    expect(mine && limitText(mine, NOW)).toBe(en.usageLimitSignedOut);
  });
});

describe('the words beside a bar', () => {
  it('names the window', () => {
    expect([300, 1440, 10_080, 43_200, 90, null].map(windowName)).toEqual(['5 hours', 'Day', 'Week', 'Month', 'This window', 'This window']);
  });

  it('gives the hour today, the weekday this week, and the date later', () => {
    expect(formatMoment(at(18, 40), NOW)).toBe(clockTime(at(18, 40)));
    expect(formatMoment(new Date(2026, 11, 15, 9).getTime(), NOW)).toBe('Tuesday');
    expect(formatMoment(new Date(2027, 0, 1).getTime(), NOW)).toBe('1 Jan');
  });

  it('says the share and when it starts over, or what is known without them', () => {
    const text = (accounts: AccountView[], plans: UsagePlanView[]) => {
      const [mine] = planLimits(accounts, plans, NOW);
      return mine && limitText(mine, NOW);
    };
    expect(text([used(codexAccount, 41)], [codex])).toBe(`41%, resets ${clockTime(at(15, 40))}`);
    expect(text([used(codexAccount, 41)], [])).toBe('41%');
    expect(text([], [claude])).toBe(`Full, resets ${clockTime(at(15, 40))}`);
    expect(text([], [{ ...claude, limitedUntil: null, resetsAt: null }])).toBe(`Full since ${clockTime(at(13, 10))}`);
    expect(text([], [copilot])).toBe('No limit reported yet');
  });
});

describe('the one sentence', () => {
  it('says there is room, and which plan is the fullest', () => {
    expect(lead([used(claudeAccount, 62), used(codexAccount, 18)], [codex])).toEqual({
      title: 'You have room on your plans',
      line: 'Claude Max is the fullest, at 62%.',
    });
    expect(lead([], [codex])).toEqual({ title: 'You have room on Codex', line: `Codex is the fullest, at 62%. It resets ${clockTime(at(15, 40))}.` });
  });

  it('names the plan close to its limit, or full, and what still has room', () => {
    expect(lead([used(claudeAccount, 81), used(codexAccount, 18)], []).title).toBe('Claude Max is close to its limit');
    expect(lead([used(codexAccount, 18)], [claude])).toEqual({
      title: `Claude Code is full until ${clockTime(at(15, 40))}`,
      line: 'Codex Pro still has room, at 18%.',
    });
  });

  it('says when every plan is full, and until when', () => {
    expect(lead([used(codexAccount, 100, at(14, 0))], [claude])).toEqual({ title: `Every plan is full until ${clockTime(at(14, 0))}`, line: en.usageLeadWait });
    expect(lead([], [{ ...claude, limitedUntil: null, resetsAt: null }]).title).toBe('Claude Code is full');
  });

  it('counts the full ones when some still have room', () => {
    const third = { ...used(claudeAccount, 10), label: 'Spare', accountId: 'a0000000-0000-4000-8000-00000000000e', ownProfile: true };
    expect(lead([used(codexAccount, 100), third], [claude]).title).toBe('2 of your plans are full');
  });

  it('says so when nothing is known, or no plan is set up', () => {
    expect(lead([], [copilot])).toEqual({ title: en.usageLeadUnknown, line: en.usageLeadUnknownLine });
    expect(lead([keyAccount], [])).toEqual({ title: en.usageLeadNone, line: en.usageLeadNoneLine });
  });
});

describe('plan limits on the usage screen', () => {
  const show = (options: MockBridgeOptions, bridge: MajarraBridge = createMockBridge(options)) =>
    render(
      <main>
        <UsageScreen bridge={bridge} today={{ tokens: 0, costUsd: 0, capUsd: null }} onClose={() => {}} />
      </main>,
    );

  it('leads with the sentence, then a bar per plan with the bots that run on it', async () => {
    show({ usage: { runs: {}, daily: () => [], plans: () => [{ ...codex, resetsAt: Date.now() + 3_600_000, usedPercent: 91 }] } });
    expect(await screen.findByText('You have room on your plans')).toBeInTheDocument();
    const plans = screen.getByRole('group', { name: en.usagePlansTitle });
    const max = within(plans).getByRole('region', { name: 'Claude Max' });
    const meter = within(max).getByRole('meter', { name: 'Claude Max, This window' });
    expect(meter).toHaveAttribute('aria-valuenow', '62');
    expect(meter).not.toHaveAttribute('data-near');
    // Every sample bot runs on Claude Code; none on Codex.
    expect(within(max).getByText(SAMPLE_BOTS.map((b) => b.name).join(', '))).toBeInTheDocument();
    const pro = within(plans).getByRole('region', { name: 'Codex Pro' });
    expect(within(pro).getByRole('meter', { name: 'Codex Pro, 5 hours' })).toHaveAttribute('aria-valuenow', '18');
    expect(within(pro).getByText(en.usageLimitNoBots)).toBeInTheDocument();
    expect(plans).toHaveTextContent(en.usagePlansNote);
  });

  it('marks the bar of a plan close to its limit', async () => {
    show({ accounts: [used(claudeAccount, 88)] });
    expect(await screen.findByRole('meter', { name: 'Claude Max, This window' })).toHaveAttribute('data-near', 'true');
  });

  it('says what happens at the limit, as the person set it, and only with another account to move to', async () => {
    const { unmount } = show({ accountSettings: { askBeforeSwitch: true, sameCompany: false } });
    expect(await screen.findByText(new RegExp(en.usageLimitSwitchAsk.replace(/[.]/g, '\\.')))).toBeInTheDocument();
    unmount();
    show({ accounts: [claudeAccount] });
    const plans = await screen.findByRole('group', { name: en.usagePlansTitle });
    expect(plans).not.toHaveTextContent(en.usageLimitSwitch);
    expect(plans).not.toHaveTextContent(en.usageLimitSwitchAsk);
  });

  it('shows no money for a plan', async () => {
    show({ accounts: [claudeAccount, codexAccount] });
    const plans = await screen.findByRole('group', { name: en.usagePlansTitle });
    expect(plans.textContent).not.toContain('$');
    expect(screen.queryByRole('heading', { name: en.usageMoneyTitle })).toBeNull();
  });

  it('keeps what it read when only one of the two answers fails, says what is missing, and tries again', async () => {
    const user = userEvent.setup();
    const inner = createMockBridge({ accounts: [used(claudeAccount, 62), codexAccount, keyAccount] });
    let failing: string | null = 'usage.plans';
    const bridge = {
      ...inner,
      invoke: async (channel: string, payload: unknown) =>
        channel === failing ? { ok: false, error: { code: 'INTERNAL', message: 'x' } } : inner.invoke(channel as never, payload as never),
    } as unknown as MajarraBridge;
    show({}, bridge);
    expect(await screen.findByText(en.usagePlansUnread)).toBeInTheDocument();
    expect(screen.getByRole('meter', { name: /^Claude Max/ })).toHaveAttribute('aria-valuenow', '62');
    // Not "no limit reported yet": nobody knows.
    expect(within(screen.getByRole('region', { name: 'Codex Pro' })).queryByText(en.usageLimitUnknown)).toBeNull();
    expect(await screen.findByRole('region', { name: 'OpenAI key' })).toBeInTheDocument();
    failing = null;
    await user.click(screen.getByRole('button', { name: en.retry }));
    await waitFor(() => expect(screen.queryByText(en.usagePlansUnread)).toBeNull());
    expect(await screen.findByRole('meter', { name: /^Claude Max/ })).toBeInTheDocument();
  });

  it('never says "no plans yet" over accounts it could not read', async () => {
    const inner = createMockBridge({});
    const bridge = {
      ...inner,
      invoke: async (channel: string, payload: unknown) =>
        channel === 'accounts.list'
          ? { ok: false, error: { code: 'INTERNAL', message: 'x' } }
          : channel === 'usage.plans'
            ? { ok: true, data: { plans: [] } }
            : inner.invoke(channel as never, payload as never),
    } as unknown as MajarraBridge;
    show({}, bridge);
    expect(await screen.findByText(en.usagePlansError)).toBeInTheDocument();
    expect(screen.queryByText(en.usageLeadNone)).toBeNull();
    expect(screen.getByRole('button', { name: en.retry })).toBeInTheDocument();
  });

  it('tries again when the plans cannot be read, and reads them again after a run', async () => {
    const user = userEvent.setup();
    const inner = createMockBridge({});
    let failing = true;
    let share = 62;
    const bridge = {
      ...inner,
      invoke: async (channel: string, payload: unknown) => {
        if (failing && (channel === 'accounts.list' || channel === 'usage.plans')) return { ok: false, error: { code: 'INTERNAL', message: 'x' } };
        if (channel === 'accounts.list') {
          return { ok: true, data: { accounts: [used(claudeAccount, share)], ownOrder: false, settings: { askBeforeSwitch: false, sameCompany: false } } };
        }
        return inner.invoke(channel as never, payload as never);
      },
    } as unknown as MajarraBridge;
    show({}, bridge);
    expect(await screen.findByText(en.usagePlansError)).toBeInTheDocument();
    failing = false;
    await user.click(screen.getByRole('button', { name: en.retry }));
    const meter = await screen.findByRole('meter', { name: /^Claude Max/ });
    expect(meter).toHaveAttribute('aria-valuenow', '62');
    share = 70;
    act(() => inner.emitUsageUpdated({ tokens: 1, costUsd: 0, backgroundCostUsd: 0, capUsd: null }));
    await waitFor(() => expect(screen.getByRole('meter', { name: /^Claude Max/ })).toHaveAttribute('aria-valuenow', '70'));
  });
});
