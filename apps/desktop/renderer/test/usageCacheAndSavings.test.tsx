/**
 * P9-F1: cache share per bot (a column of the per-bot table) and per conversation (a collapsed
 * part of the same block, read only when opened), and the "Ways to save tokens" switch group.
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MajarraBridge } from '../src/bridge';
import { I18nProvider, type Locale } from '../src/i18n';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS, type MockBridgeOptions } from '../src/mockBridge';
import { readTokenSavings, readUsageThread } from '../src/usage/api';
import { BotUsage } from '../src/usage/BotUsage';
import { TokenSavingsBlock } from '../src/usage/TokenSavingsBlock';
import { sampleUsage } from '../src/usage/sampleUsage';
import en from '../src/i18n/en.json';
import ar from '../src/i18n/ar.json';

const NOW = new Date(2026, 11, 11, 18, 30);
const IDS = SAMPLE_THREADS.map((t) => t.id);
const BOT_IDS = SAMPLE_BOTS.map((b) => b.id);

function renderBots(bridge: MajarraBridge, locale: Locale = 'en') {
  return render(
    <I18nProvider locale={locale}>
      <main>
        <BotUsage bridge={bridge} days={30} />
      </main>
    </I18nProvider>,
  );
}

describe('cache share readers', () => {
  it('accept the ledger shape of a thread row and drop anything off it', () => {
    const row = sampleUsage(IDS, NOW, BOT_IDS).threads?.(30)[0];
    expect(row).toBeDefined();
    expect(readUsageThread(row)).toEqual(row);
    expect(readUsageThread({ ...row, cacheShare: null })?.cacheShare).toBeNull();
    for (const bad of [{ ...row, cacheShare: 1.5 }, { ...row, threadId: '' }, { ...row, runs: -1 }, { ...row, title: 7 }, null]) {
      expect(readUsageThread(bad)).toBeNull();
    }
  });

  it('read the savings switches field by field', () => {
    expect(readTokenSavings({ toolOutputStore: true, outputTrim: false })).toEqual({ toolOutputStore: true, outputTrim: false });
    for (const bad of [
      null,
      {},
      { toolOutputStore: true },
      { toolOutputStore: 'yes', outputTrim: false },
      { toolOutputStore: true, outputTrim: 1 },
      { toolOutputStore: true, outputTrim: false, repoMap: true },
    ]) {
      expect(readTokenSavings(bad)).toBeNull();
    }
  });
});

describe('cache share per bot', () => {
  it('adds a cache share column to the per-bot table, read over all input tokens', async () => {
    const sample = sampleUsage(IDS, NOW, BOT_IDS);
    renderBots(createMockBridge({ threads: SAMPLE_THREADS, usage: sample }));
    const table = await screen.findByRole('table');
    expect(within(table).getByRole('columnheader', { name: en.usageColCacheShare })).toBeTruthy();
    const first = sample.bots?.(30)[0];
    expect(first).toBeDefined();
    if (!first) return;
    const share = Math.round((first.cacheReadTokens / (first.inputTokens + first.cacheReadTokens + first.cacheWriteTokens)) * 100);
    const row = within(table).getAllByRole('row')[1];
    expect(row?.querySelector('[data-cache-share]')?.textContent).toBe(`${share}%`);
  });

  it('shows a dash, not 0%, for a bot with no input at all', async () => {
    const sample = sampleUsage(IDS, NOW, BOT_IDS);
    const bots = () =>
      (sample.bots?.(30) ?? []).slice(0, 1).map((b) => ({ ...b, inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, tokens: b.outputTokens }));
    renderBots(createMockBridge({ threads: SAMPLE_THREADS, usage: { ...sample, bots } }));
    const table = await screen.findByRole('table');
    const cell = within(table).getAllByRole('row')[1]?.querySelector('[data-cache-share]');
    expect(cell?.textContent).toContain(en.usageNoValueMark);
    expect(cell?.textContent).toContain(en.usageNotReported);
  });
});

describe('cache share per conversation', () => {
  it('stays folded and unread until opened, then lists the conversations by tokens', async () => {
    const sample = sampleUsage(IDS, NOW, BOT_IDS);
    const mock = createMockBridge({ threads: SAMPLE_THREADS, usage: sample });
    const invoke = vi.fn((channel: string, payload: unknown) => mock.invoke(channel as never, payload as never));
    const bridge = { ...mock, invoke } as unknown as MajarraBridge;
    renderBots(bridge);
    await screen.findByRole('table');
    const asked = () => invoke.mock.calls.filter(([c]) => c === 'usage.threads');
    expect(asked()).toHaveLength(0);

    await userEvent.click(screen.getByText(en.usageThreadsSummary));
    const region = await screen.findByRole('region', { name: en.usageThreadsRegion });
    expect(asked()).toEqual([['usage.threads', { days: 30 }]]);
    const expected = sample.threads?.(30) ?? [];
    const rows = within(region).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(expected.length);
    const titles = new Map(SAMPLE_THREADS.map((t) => [t.id, t.title]));
    expect(within(rows[0] as HTMLElement).getByRole('rowheader').textContent).toBe(titles.get(expected[0]?.threadId ?? ''));
    expect(rows[0]?.querySelector('[data-cache-share]')?.textContent).toBe(`${Math.round((expected[0]?.cacheShare ?? 0) * 100)}%`);
  });

  it('says so when no conversation used tokens, and offers a retry when the ledger fails', async () => {
    const mock = createMockBridge({ threads: SAMPLE_THREADS });
    let failing = true;
    const invoke = vi.fn((channel: string, payload: unknown) =>
      failing && channel === 'usage.threads'
        ? Promise.resolve({ ok: false, error: { code: 'INTERNAL', message: 'x' } })
        : mock.invoke(channel as never, payload as never),
    );
    renderBots({ ...mock, invoke } as unknown as MajarraBridge);
    await screen.findByText(en.usageThreadsSummary);
    await userEvent.click(screen.getByText(en.usageThreadsSummary));
    const retry = await screen.findByRole('button', { name: en.usageRetry });
    failing = false;
    await userEvent.click(retry);
    await waitFor(() => expect(screen.getByText('No conversation used tokens in the last 30 days.')).toBeTruthy());
  });

  it('reads in Arabic', async () => {
    renderBots(createMockBridge({ threads: SAMPLE_THREADS, usage: sampleUsage(IDS, NOW, BOT_IDS) }), 'ar');
    await userEvent.click(await screen.findByText(ar.usageThreadsSummary));
    expect(await screen.findByRole('region', { name: ar.usageThreadsRegion })).toBeTruthy();
  });
});

describe('Ways to save tokens', () => {
  const renderBlock = (opts: MockBridgeOptions = {}, locale: Locale = 'en') => {
    const mock = createMockBridge(opts);
    render(
      <I18nProvider locale={locale}>
        <TokenSavingsBlock bridge={mock} />
      </I18nProvider>,
    );
    return { mock, user: userEvent.setup() };
  };

  it('is off by default, says it is not measured yet and what it does, and saves through main', async () => {
    const { mock, user } = renderBlock();
    const box = await screen.findByRole('checkbox', { name: en.usageSavingsToolOutput });
    expect(box).not.toBeChecked();
    expect(screen.getByText(en.usageSavingsIntro)).toBeInTheDocument();
    expect(screen.getByText(en.usageSavingsToolOutputHint)).toBeInTheDocument();
    expect(en.usageSavingsIntro).toMatch(/not measured/i);
    await user.click(box);
    expect(box).toBeChecked();
    expect(mock.tokenSavings()).toEqual({ toolOutputStore: true, outputTrim: false });
    await user.click(box);
    expect(mock.tokenSavings()).toEqual({ toolOutputStore: false, outputTrim: false });
  });

  it('has an output-trimming switch for Claude (P9-B3), off by default, saved without touching the other', async () => {
    const { mock, user } = renderBlock({ tokenSavings: { toolOutputStore: true } });
    const trim = await screen.findByRole('checkbox', { name: en.usageSavingsOutputTrim });
    expect(trim).not.toBeChecked();
    expect(screen.getByText(en.usageSavingsOutputTrimHint)).toBeInTheDocument();
    expect(en.usageSavingsOutputTrimHint).toMatch(/not measured/i);
    expect(en.usageSavingsOutputTrimHint).toMatch(/error lines/i);
    await user.click(trim);
    expect(trim).toBeChecked();
    expect(mock.tokenSavings()).toEqual({ toolOutputStore: true, outputTrim: true });
    expect(screen.getByRole('checkbox', { name: en.usageSavingsToolOutput })).toBeChecked();
  });

  it('only offers the switches that are built', async () => {
    renderBlock({ tokenSavings: { toolOutputStore: true, outputTrim: true } });
    expect(await screen.findByRole('checkbox', { name: en.usageSavingsToolOutput })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: en.usageSavingsOutputTrim })).toBeChecked();
    expect(screen.getAllByRole('checkbox')).toHaveLength(2);
  });

  it('keeps the box as it was and says so when a save fails', async () => {
    const mock = createMockBridge();
    const bridge = {
      ...mock,
      invoke: (channel: string, payload: unknown) =>
        channel === 'settings.setTokenSavings'
          ? Promise.resolve({ ok: false, error: { code: 'INTERNAL', message: 'x' } })
          : mock.invoke(channel as never, payload as never),
    } as unknown as MajarraBridge;
    render(
      <I18nProvider locale="en">
        <TokenSavingsBlock bridge={bridge} />
      </I18nProvider>,
    );
    const box = await screen.findByRole('checkbox', { name: en.usageSavingsToolOutput });
    await userEvent.click(box);
    expect(await screen.findByRole('alert')).toHaveTextContent(en.usageSavingsSaveFailed);
    expect(box).not.toBeChecked();
  });

  it('stays out of the way with an older main', async () => {
    const mock = createMockBridge();
    const bridge = { ...mock, channels: mock.channels.filter((c) => !c.startsWith('settings.') || !c.endsWith('TokenSavings')) } as MajarraBridge;
    const { container } = render(
      <I18nProvider locale="en">
        <TokenSavingsBlock bridge={bridge} />
      </I18nProvider>,
    );
    await waitFor(() => expect(container.querySelector('.usage-savings')).toBeNull());
  });

  it('shows in Arabic, with the same plain warning', async () => {
    renderBlock({}, 'ar');
    expect(await screen.findByRole('checkbox', { name: ar.usageSavingsToolOutput })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: ar.usageSavingsOutputTrim })).toBeInTheDocument();
    expect(screen.getByText(ar.usageSavingsIntro)).toBeInTheDocument();
    expect(ar.usageSavingsOutputTrimHint).toMatch(/لم تُقَس|لم تُقس/);
    expect(ar.usageSavingsIntro).toMatch(/لم تُقَس|لم تُقس/);
  });
});
