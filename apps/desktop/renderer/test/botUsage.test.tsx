import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MajarraBridge } from '../src/bridge';
import { I18nProvider, type Locale } from '../src/i18n';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS } from '../src/mockBridge';
import { readUsageBot, readUsageWeek, type UsageWeekView } from '../src/usage/api';
import { BotUsage } from '../src/usage/BotUsage';
import { botShares, weekChange } from '../src/usage/format';
import { sampleUsage } from '../src/usage/sampleUsage';

// P12-O4: spend per bot and the weekly meter, from usage.bots and usage.week.
const NOW = new Date(2026, 11, 11, 18, 30);
const IDS = SAMPLE_THREADS.map((t) => t.id);
const BOT_IDS = SAMPLE_BOTS.map((b) => b.id);

function renderPanel(bridge: MajarraBridge, locale: Locale = 'en') {
  return render(
    <I18nProvider locale={locale}>
      <main>
        <BotUsage bridge={bridge} />
      </main>
    </I18nProvider>,
  );
}

const rows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);

describe('per-bot usage readers', () => {
  const sample = sampleUsage(IDS, NOW, BOT_IDS);
  it('accept the ledger shapes and drop anything off them', () => {
    const bot = sample.bots?.(14)[0];
    expect(readUsageBot(bot)).toEqual(bot);
    expect(readUsageBot({ ...bot, botId: null })?.botId).toBeNull();
    for (const bad of [{ ...bot, botId: '' }, { ...bot, tokens: -1 }, { ...bot, costEstimated: 'no' }, null]) {
      expect(readUsageBot(bad)).toBeNull();
    }
    const week = sample.week?.();
    expect(readUsageWeek(week)).toEqual(week);
    expect(readUsageWeek({ ...week, from: 'last week' })).toBeNull();
    expect(readUsageWeek({ ...week, capUsd: -1 })).toBeNull();
  });

  it('compare the weeks and share the period out', () => {
    expect(weekChange(1, 0)).toEqual({ kind: 'first' });
    expect(weekChange(1.02, 1)).toEqual({ kind: 'same' });
    expect(weekChange(1.5, 1)).toEqual({ kind: 'up', percent: 50 });
    expect(weekChange(0.25, 1)).toEqual({ kind: 'down', percent: 75 });
    expect(botShares([{ costUsd: 3, tokens: 1 }, { costUsd: 1, tokens: 99 }])).toEqual([75, 25]);
    expect(botShares([{ costUsd: 0, tokens: 30 }, { costUsd: 0, tokens: 10 }])).toEqual([75, 25]);
    expect(botShares([{ costUsd: 0, tokens: 0 }])).toEqual([0]);
  });
});

describe('BotUsage', () => {
  it('lists each bot by name with the numbers the ledger sent, most spent first', async () => {
    const sample = sampleUsage(IDS, NOW, BOT_IDS);
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, usage: sample });
    renderPanel(bridge);
    await waitFor(() => expect(screen.getByRole('table')).toBeTruthy());
    const expected = sample.bots?.(14) ?? [];
    expect(rows()).toHaveLength(expected.length);
    const names = new Map(SAMPLE_BOTS.map((b) => [b.id, b.name]));
    rows().forEach((row, i) => {
      const bot = expected[i];
      expect(row.getAttribute('data-bot')).toBe(bot?.botId ?? 'none');
      const header = within(row).getByRole('rowheader').textContent;
      expect(header).toBe(bot?.botId ? names.get(bot.botId) : 'Chats without a bot');
      expect(row.textContent).toContain(bot?.runs.toLocaleString('en-US'));
    });
    // The rows add up to the ledger's runs over the same 14 days.
    const days = sample.daily(14);
    expect(expected.reduce((s, b) => s + b.runs, 0)).toBe(days.reduce((s, d) => s + d.runs, 0));
    expect(expected.reduce((s, b) => s + b.tokens, 0)).toBe(days.reduce((s, d) => s + d.tokens, 0));
  });

  it('names a deleted bot plainly', async () => {
    const bridge = createMockBridge({
      threads: SAMPLE_THREADS,
      usage: {
        ...sampleUsage(IDS, NOW),
        bots: () => (sampleUsage(IDS, NOW, BOT_IDS).bots?.(14) ?? []).slice(0, 1).map((b) => ({ ...b, botId: 'gone-bot' })),
      },
    });
    renderPanel(bridge);
    await waitFor(() => expect(screen.getByText('A deleted bot')).toBeTruthy());
  });

  it('shows the week against the week before, and against seven days of the cap when one is set', async () => {
    const week: UsageWeekView = {
      from: '2026-12-05',
      to: '2026-12-11',
      costUsd: 3,
      tokens: 120_000,
      runs: 9,
      costEstimated: false,
      uncostedRuns: 2,
      previousCostUsd: 2,
      previousTokens: 80_000,
      capUsd: 14,
    };
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, usage: { ...sampleUsage(IDS, NOW), week: () => week } });
    renderPanel(bridge);
    const meter = await screen.findByRole('meter');
    expect(meter.getAttribute('aria-valuenow')).toBe('21');
    expect(meter.getAttribute('aria-valuetext')).toContain('seven days');
    expect(screen.getByText(/50% more than the week before/)).toBeTruthy();
    expect(screen.getByText(/no cost reported: 2/)).toBeTruthy();
  });

  it('says how to see the week against a cap when none is set, and when nothing ran', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS });
    renderPanel(bridge);
    await waitFor(() => expect(screen.getByText('Set a daily cap to see this week against it.')).toBeTruthy());
    expect(screen.getByText('Nothing was spent the week before.')).toBeTruthy();
    expect(screen.getByText('No bot ran in the last 14 days.')).toBeTruthy();
    expect(screen.queryByRole('meter')).toBeNull();
  });

  it('reads again after a usage update, and offers a retry when the ledger fails', async () => {
    const sample = sampleUsage(IDS, NOW, BOT_IDS);
    const mock = createMockBridge({ threads: SAMPLE_THREADS, usage: sample });
    let failing = false;
    const invoke = vi.fn((channel: string, payload: unknown) =>
      failing ? Promise.resolve({ ok: false, error: { code: 'INTERNAL', message: 'x' } }) : mock.invoke(channel as never, payload as never),
    );
    const bridge = { ...mock, invoke } as unknown as MajarraBridge;
    renderPanel(bridge);
    await waitFor(() => expect(screen.getByRole('table')).toBeTruthy());
    const asked = () => invoke.mock.calls.filter(([c]) => c === 'usage.bots').length;
    const before = asked();
    mock.emitUsageUpdated({ tokens: 0, costUsd: 0, backgroundCostUsd: 0, capUsd: null });
    await waitFor(() => expect(asked()).toBe(before + 1));

    failing = true;
    mock.emitUsageUpdated({ tokens: 0, costUsd: 0, backgroundCostUsd: 0, capUsd: null });
    const retry = await screen.findByRole('button', { name: 'Try again' });
    failing = false;
    await userEvent.click(retry);
    await waitFor(() => expect(screen.getByRole('table')).toBeTruthy());
  });

  it('reads in Arabic', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, usage: sampleUsage(IDS, NOW, BOT_IDS) });
    renderPanel(bridge, 'ar');
    await waitFor(() => expect(screen.getByRole('heading', { name: 'الصرف حسب البوت، آخر 14 يومًا' })).toBeTruthy());
    expect(screen.getByText('هذا الأسبوع')).toBeTruthy();
  });
});
