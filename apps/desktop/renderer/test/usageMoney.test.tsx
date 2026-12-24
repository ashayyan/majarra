import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MajarraBridge } from '../src/bridge';
import { createMockBridge, SAMPLE_ACCOUNTS, SAMPLE_THREADS } from '../src/mockBridge';
import type { UsageEngineView } from '../src/usage/api';
import { payerOf } from '../src/usage/engineKinds';
import { MoneyBlock } from '../src/usage/MoneyBlock';
import { fetchMoney, MONEY_DAYS, moneyView } from '../src/usage/money';
import { sampleUsage } from '../src/usage/sampleUsage';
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
    expect(['openai', 'anthropic', 'openrouter'].map((e) => payerOf(e, false))).toEqual(['key', 'key', 'key']);
    // Claude Code reports a cost on a plan too; it is still the plan that pays.
    expect(['claude', 'codex', 'copilot'].map((e) => payerOf(e, true))).toEqual(['plan', 'plan', 'plan']);
    expect(payerOf('ollama', true)).toBe('local');
    expect([payerOf('opencode', true), payerOf('opencode', false)]).toEqual(['key', 'plan']);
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
    expect(money).toMatchObject({ today: 0.1, month: 0.3, only: false });
    expect(money?.days).toEqual([0.2, 0, 0.1]);
  });

  it('is nothing at all for someone on plans alone', () => {
    expect(moneyView([], [row('claude', 3), row('ollama', 0)])).toBeNull();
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
  const show = (bridge: MajarraBridge, extra: Partial<Parameters<typeof MoneyBlock>[0]> = {}) =>
    render(<MoneyBlock bridge={bridge} keys={[]} today={TODAY} todayDay="2026-12-11" {...extra} />);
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
    const days = within(chart).getAllByRole('img');
    expect(days).toHaveLength(14);
    expect(days.at(-1)).toHaveAccessibleName(/^Today, Fri 11 Dec: .*Total \$/);
    // One tab stop for the whole chart; the arrows walk it.
    expect(days.filter((d) => d.tabIndex === 0)).toHaveLength(1);
    (days.at(-1) as HTMLElement).focus();
    await user.keyboard('{ArrowLeft}');
    expect(days.at(-2)).toHaveFocus();
    await user.keyboard('{Home}');
    expect(days[0]).toHaveFocus();
    const keys = [...chart.querySelectorAll('tr[data-engine] .chart-key')].map((k) => k.getAttribute('data-c'));
    expect(keys).toEqual(['1', '2']);
    await user.click(within(chart).getByText(en.usageShowEachDay));
    const table = screen.getByRole('table', { name: 'API key spending, last 14 days' });
    expect(within(table).getAllByRole('row')).toHaveLength(15);
  });

  it("shows each key's own cap, and the daily cap when one is set", async () => {
    show(createMockBridge({}), { keys: KEYS, today: { ...TODAY, costUsd: 1.9, capUsd: 2 } });
    const key = await screen.findByRole('region', { name: 'OpenAI key' });
    expect(within(key).getByRole('meter')).toHaveAttribute('aria-valuetext', '$20.00 of $50.00');
    const cap = screen.getByRole('meter', { name: en.budgetLabel });
    expect(cap).toHaveAttribute('aria-valuenow', '95');
    expect(cap).toHaveAttribute('aria-valuetext', '95% of the $2.00 cap');
    expect(cap).toHaveAttribute('data-near', 'true');
    expect(await screen.findByText(en.usageMoneyNone)).toBeInTheDocument();
    expect(screen.queryByText(en.usageCapNone)).toBeNull();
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
    await user.click(screen.getByRole('button', { name: en.usageRetry }));
    expect(await screen.findByRole('figure')).toBeInTheDocument();
  });
});
