import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MajarraBridge } from '../src/bridge';
import { createMockBridge, SAMPLE_ACCOUNTS, SAMPLE_BOTS, SAMPLE_THREADS } from '../src/mockBridge';
import { readRuns } from '../src/usage/ActivityBlock';
import type { UsageEngineView, UsageRun } from '../src/usage/api';
import { payerOf } from '../src/usage/engineKinds';
import { MoneyBlock } from '../src/usage/MoneyBlock';
import { fetchMoney, MONEY_DAYS, moneyView } from '../src/usage/money';
import { sampleUsage } from '../src/usage/sampleUsage';
import { useLedger } from '../src/usage/useLedger';
import en from '../src/i18n/en.json';

/** Money on the usage screen: API keys only, in a section of its own. */
const NOW = new Date(2026, 11, 11, 18, 30);
const IDS = SAMPLE_THREADS.map((t) => t.id);
const row = (engine: string, costUsd: number, extra: Partial<UsageEngineView> = {}): UsageEngineView => ({
  engine,
  model: 'm',
  runs: 2,
  costedRuns: 2,
  costUsd,
  costEstimated: false,
  ...extra,
});
const KEYS = SAMPLE_ACCOUNTS.filter((a) => a.kind === 'api_key');
const TODAY = { tokens: 0, costUsd: 0, capUsd: null };

describe('who pays for a run', () => {
  it('is the key, the plan, or nobody for a model on this PC', () => {
    expect(['openai', 'anthropic', 'openrouter'].map(payerOf)).toEqual(['key', 'key', 'key']);
    // As in main: whatever a tool reports, an engine that is no key's and not this PC's runs on a plan.
    const plans = ['claude', 'codex', 'copilot', 'opencode', 'devin', 'antigravity', 'grok', 'cursor'];
    expect(plans.map(payerOf)).toEqual(plans.map(() => 'plan'));
    expect(payerOf('ollama')).toBe('local');
  });
});

describe('moneyView', () => {
  it('works each day out from the running sums, and leaves plans out', () => {
    // Over the last 1, 2 and 3 days: 0.10, 0.10, 0.25 on OpenAI.
    const running = [
      [row('openai', 0.1), row('claude', 9)],
      [row('openai', 0.1), row('claude', 12)],
      [row('openai', 0.25), row('gemini', 0.05), row('claude', 20)],
    ];
    const money = moneyView(running, [row('openai', 0.25), row('gemini', 0.05), row('claude', 40)]);
    expect(money?.rows.map((r) => [r.engine, r.days])).toEqual([
      ['openai', [0.15, 0, 0.1]],
      ['gemini', [0.05, 0, 0]],
    ]);
    expect(money).toMatchObject({ today: 0.1, month: 0.3 });
    expect(money?.days).toEqual([0.2, 0, 0.1]);
  });

  it('is nothing at all for someone on plans alone', () => {
    expect(moneyView([], [row('claude', 3), row('opencode', 2), row('devin', 1), row('ollama', 0)])).toBeNull();
  });

  it('counts the runs that reported no cost, and marks an estimate', () => {
    const money = moneyView([[]], [row('openai', 0.1, { runs: 5, costEstimated: true })]);
    expect(money).toMatchObject({ uncosted: 3, estimated: true });
  });
});

describe('fetchMoney', () => {
  it('asks once when there is no key to pay for, and day by day when there is', async () => {
    const ask = (rows: UsageEngineView[]) => {
      const invoke = vi.fn(async () => ({ ok: true, data: { engines: rows } }));
      return { bridge: { channels: [], invoke } as unknown as MajarraBridge, invoke };
    };
    const plans = ask([row('claude', 1)]);
    expect(await fetchMoney(plans.bridge)).toEqual({ ok: true, money: null });
    expect(plans.invoke).toHaveBeenCalledTimes(1);
    const keys = ask([row('openai', 1)]);
    expect((await fetchMoney(keys.bridge)).ok).toBe(true);
    expect(keys.invoke).toHaveBeenCalledTimes(1 + MONEY_DAYS);
  });
});

describe('MoneyBlock', () => {
  function Money({ bridge, ...extra }: Partial<Parameters<typeof MoneyBlock>[0]> & { bridge: MajarraBridge }) {
    const runs = useLedger(bridge, readRuns);
    return <MoneyBlock bridge={bridge} keys={[]} today={TODAY} todayDay="2026-12-11" runs={runs} {...extra} />;
  }
  const show = (bridge: MajarraBridge, extra: Partial<Parameters<typeof MoneyBlock>[0]> = {}) => render(<Money bridge={bridge} {...extra} />);
  const sample = () => createMockBridge({ threads: SAMPLE_THREADS, usage: sampleUsage(IDS, NOW) });

  it('is not there at all for someone on plans alone', async () => {
    const { container } = show(createMockBridge({}));
    await vi.waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it("leads with today's spending, then the week and the month, and sums to its own table", async () => {
    const usage = sampleUsage(IDS, NOW);
    show(sample());
    const today = await screen.findByText(en.usageTodayCost, { selector: 'dt' });
    const figure = today.nextElementSibling?.querySelector('data');
    expect(figure).toHaveClass('figure', 'figure-main');
    const spent = (days: number) =>
      (usage.engines?.(days) ?? []).filter((r) => ['openai', 'gemini'].includes(r.engine)).reduce((s, r) => s + r.costUsd, 0);
    expect(Number(figure?.getAttribute('value'))).toBeCloseTo(spent(1), 9);
    const month = screen.getByText(en.usageMoneyMonth, { selector: 'dt' }).nextElementSibling?.querySelector('data');
    expect(Number(month?.getAttribute('value'))).toBeCloseTo(spent(30), 9);
    const table = within(screen.getByRole('region', { name: en.usageMoneyTable })).getByRole('table');
    expect(within(table).getAllByRole('rowheader').map((h) => h.textContent)).toEqual(['OpenAI API', 'Gemini API']);
    // No plan engine, in the table or the chart.
    expect(document.body.textContent).not.toContain('Claude Code');
  });

  it('draws 14 days, one colour a provider, and every day reads by focus and as a table', async () => {
    const user = userEvent.setup();
    show(sample());
    const chart = await screen.findByRole('figure', { name: 'API key spending, last 14 days' });
    expect(chart.querySelectorAll('.day-chart-day')).toHaveLength(14);
    // One control for the whole chart; the arrows walk it, and nothing is picked by reading.
    const days = within(chart).getByRole('slider', { name: 'API key spending, last 14 days' });
    expect(days).toHaveAttribute('aria-valuetext', expect.stringMatching(/^Today, Fri 11 Dec: .*Total \$/));
    days.focus();
    await user.keyboard('{ArrowLeft}');
    expect(days).toHaveAttribute('aria-valuetext', expect.stringMatching(/^Thu 10 Dec: /));
    await user.keyboard('{Home}');
    expect(days).toHaveAttribute('aria-valuenow', '1');
    expect(days).toHaveFocus();
    expect(chart.querySelector('[data-picked]')).toBeNull();
    const keys = [...chart.querySelectorAll('tr[data-engine] .chart-key')].map((k) => k.getAttribute('data-c'));
    expect(keys).toEqual(['1', '2']);
    await user.click(within(chart).getByText(en.usageShowEachDay));
    const table = screen.getByRole('table', { name: 'API key spending, last 14 days' });
    expect(within(table).getAllByRole('row')).toHaveLength(15);
  });

  const spending = (engines: (days: number) => UsageEngineView[]) => createMockBridge({ usage: { runs: {}, daily: () => [], engines } });

  it("shows each key's own cap, and the daily cap when one is set", async () => {
    show(spending(() => [row('openai', 1.9)]), { keys: KEYS, today: { ...TODAY, costUsd: 1.9, capUsd: 2 } });
    const key = await screen.findByRole('region', { name: 'OpenAI key' });
    expect(within(key).getByRole('meter')).toHaveAttribute('aria-valuetext', '$20.00 of $50.00');
    const cap = await screen.findByRole('meter', { name: en.budgetLabel });
    expect(cap).toHaveAttribute('aria-valuenow', '95');
    expect(cap).toHaveAttribute('aria-valuetext', '95% of the $2.00 cap');
    expect(cap).toHaveAttribute('data-near', 'true');
    // The week stands beside it, against seven daily caps.
    expect(screen.getByRole('meter', { name: 'Daily cap, 7 days' })).toHaveAttribute('aria-valuetext', '$1.90 of $14.00');
    expect(screen.queryByText(en.usageCapNone)).toBeNull();
  });

  it('fills the daily cap with the keys alone on a day that plans ran too', async () => {
    // The ledger's own total for the day is $1.90, but $1.40 of it is what plan tools reported.
    show(spending(() => [row('openai', 0.5), row('claude', 1.2), row('opencode', 0.2)]), { today: { ...TODAY, costUsd: 1.9, capUsd: 2 } });
    expect(await screen.findByRole('meter', { name: en.budgetLabel })).toHaveAttribute('aria-valuetext', '25% of the $2.00 cap');
  });

  it('says nothing was spent when only a cap or a key is set', async () => {
    show(createMockBridge({}), { keys: KEYS, today: { ...TODAY, costUsd: 1.9, capUsd: 2 } });
    expect(await screen.findByText(en.usageMoneyNone)).toBeInTheDocument();
    expect(screen.getByRole('meter', { name: en.budgetLabel })).toHaveAttribute('aria-valuenow', '0');
  });

  it("splits the keys' cost by bot over 30 or 90 days, with what background jobs spent", async () => {
    const user = userEvent.setup();
    const [first, second] = SAMPLE_BOTS;
    const thread = SAMPLE_THREADS[0];
    if (!first || !second || !thread) throw new Error('no sample');
    const run = Object.values(sampleUsage(IDS, NOW).runs).flat()[0] as UsageRun;
    const on = (runId: string, more: Partial<UsageRun>): UsageRun => ({ ...run, engine: 'openai', runId, startedAt: NOW.toISOString(), costStatus: 'reported', costSource: 'result', ...more });
    const runs = [
      on('a', { botId: first.id, costUsd: 0.6 }),
      on('b', { botId: second.id, costUsd: 0.2, purpose: 'background' }),
      // A plan's run, whatever it says it cost, is not in here.
      on('c', { botId: first.id, costUsd: 5, engine: 'opencode' }),
      on('d', { botId: first.id, costUsd: 0.4, startedAt: new Date(2026, 9, 20, 9).toISOString() }),
    ];
    const engines = (days: number) => [row('openai', days > 30 ? 1.7 : 1, { runs: days > 30 ? 6 : 4 }), row('opencode', 5)];
    show(createMockBridge({ threads: SAMPLE_THREADS, usage: { runs: { [thread.id]: runs }, daily: () => [], engines } }));
    const part = await screen.findByRole('region', { name: en.usageBotCostTitle });
    const rows = async () => {
      const table = await within(part).findByRole('table');
      return within(table).getAllByRole('row').slice(1).map((r) => [...r.children].map((c) => c.textContent));
    };
    expect(await rows()).toEqual([
      [first.name, '60%', '1', '$0.60'],
      [second.name, '20%', '1', '$0.20'],
      [en.usageBotCostOlder, '20%', '2', '$0.20'],
    ]);
    expect(within(part).getByText('$0.20 of it went to background jobs in the last 30 days.')).toBeInTheDocument();
    await user.click(within(part).getByRole('button', { name: '90 days' }));
    await vi.waitFor(async () => expect((await rows())[0]).toEqual([first.name, '59%', '2', '$1.00']));
  });

  it('says in words when there is no daily cap, and when a key was refused', async () => {
    show(createMockBridge({}), { keys: KEYS.map((k) => ({ ...k, needsSignIn: true })) });
    expect(await screen.findByText(en.usageKeyRefused)).toBeInTheDocument();
    expect(screen.getByText(en.usageCapNone)).toBeInTheDocument();
    expect(screen.queryByRole('meter')).toBeNull();
  });

  it('counts a key with a token cap in tokens', async () => {
    const [key] = KEYS;
    if (!key) throw new Error('no key');
    show(createMockBridge({}), { keys: [{ ...key, capUsd: null, capTokens: 1_000_000, usage: { ...key.usage, percent: 90, source: 'tokens' } }] });
    expect(await screen.findByRole('meter')).toHaveAttribute('aria-valuetext', '900K of 1M tokens');
  });

  it('fetches the latest prices only on a press, and says what changed', async () => {
    const user = userEvent.setup();
    const inner = sample();
    const invoke = vi.fn(inner.invoke);
    show({ ...inner, invoke } as MajarraBridge, { keys: KEYS });
    const button = await screen.findByRole('button', { name: en.priceRefresh });
    expect(button).toHaveAccessibleDescription(en.priceRefreshHint);
    const asked = () => invoke.mock.calls.filter(([c]) => c === 'usage.refreshPrices');
    expect(asked()).toHaveLength(0);
    await user.click(button);
    expect(asked()).toEqual([['usage.refreshPrices', {}]]);
    expect(await screen.findByText('Prices from models.dev, Thu 17 Dec: 1 changed, 4 new.')).toBeInTheDocument();
    expect(screen.getByRole('listitem')).toHaveTextContent('claude-opus-5-5: input $3.00, was $4.00. Output $15.00, was $20.00.');
    expect(button).toBeEnabled();
  });

  it('says why the prices could not be read, and that nothing changed when nothing did', async () => {
    const user = userEvent.setup();
    const refresh = (answer: Record<string, unknown>) => createMockBridge({ usage: sampleUsage(IDS, NOW), planValue: { refresh: answer } });
    const { unmount } = show(refresh({ ok: false, reason: 'network' }), { keys: KEYS });
    await user.click(await screen.findByRole('button', { name: en.priceRefresh }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.priceRefreshNetwork);
    unmount();
    show(refresh({ ok: true, source: { kind: 'fetched', name: 'models.dev', date: '2026-12-17' }, changes: [], changedCount: 0, addedCount: 0, modelCount: 3 }), { keys: KEYS });
    await user.click(await screen.findByRole('button', { name: en.priceRefresh }));
    expect(await screen.findByText(en.priceRefreshSame)).toBeInTheDocument();
  });

  it('offers a retry when the ledger fails', async () => {
    const user = userEvent.setup();
    const inner = sample();
    let failing = true;
    const bridge = {
      ...inner,
      invoke: (channel: string, payload: unknown) =>
        failing && channel === 'usage.engines'
          ? Promise.resolve({ ok: false, error: { code: 'INTERNAL', message: 'x' } })
          : inner.invoke(channel as never, payload as never),
    } as unknown as MajarraBridge;
    show(bridge, { keys: KEYS });
    expect(await screen.findByRole('alert')).toHaveTextContent(en.usageMoneyError);
    failing = false;
    await user.click(screen.getByRole('button', { name: en.retry }));
    expect(await screen.findByRole('figure')).toBeInTheDocument();
  });
});
