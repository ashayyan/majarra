import { describe, expect, it } from 'vitest';
import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { App } from '../src/App';
import { BRIDGE_CHANNELS, readUsageToday, type MajarraBridge } from '../src/bridge';
import { EMPTY_GALAXY } from '../src/galaxy/model';
import { I18nProvider } from '../src/i18n';
import { createMockBridge, SAMPLE_GALAXY, SAMPLE_USAGE_TODAY } from '../src/mockBridge';
import { useTodayUsage } from '../src/shell/useTodayUsage';

// P1-B5: the header's Today KPI reads usage.today from the ledger and follows usage.updated.

const FALLBACK = { tokens: 1, costUsd: 0.01, capUsd: null };

describe('readUsageToday', () => {
  it('accepts the usage.today shape and drops anything else', () => {
    const ok = { tokens: 10, costUsd: 0.5, backgroundCostUsd: 0.01, capUsd: null };
    expect(readUsageToday(ok)).toEqual({ tokens: 10, costUsd: 0.5, capUsd: null });
    expect(readUsageToday({ ...ok, capUsd: 2 })).toEqual({ tokens: 10, costUsd: 0.5, capUsd: 2 });
    for (const bad of [
      null,
      {},
      { ...ok, tokens: -1 },
      { ...ok, tokens: 1.5 },
      { ...ok, costUsd: Number.NaN },
      { ...ok, costUsd: '0.5' },
      { ...ok, capUsd: -1 },
      { tokens: 1, costUsd: 0, capUsd: null },
    ]) {
      expect(readUsageToday(bad)).toBeNull();
    }
  });
});

describe('useTodayUsage', () => {
  it('keeps the fallback without a bridge (plain page, tests)', () => {
    const { result } = renderHook(() => useTodayUsage(null, FALLBACK));
    expect(result.current).toBe(FALLBACK);
  });

  it("asks main for today's totals, then follows usage.updated pushes", async () => {
    const bridge = createMockBridge();
    const { result } = renderHook(() => useTodayUsage(bridge, FALLBACK));
    await waitFor(() => expect(result.current).toEqual({ tokens: 12_400, costUsd: 0.31, capUsd: 2 }));
    act(() => bridge.emitUsageUpdated({ tokens: 13_000, costUsd: 0.4, backgroundCostUsd: 0.01, capUsd: 2 }));
    expect(result.current).toEqual({ tokens: 13_000, costUsd: 0.4, capUsd: 2 });
    // A push off the shape changes nothing.
    act(() => bridge.emitUsageUpdated({ tokens: 'lots' }));
    expect(result.current).toEqual({ tokens: 13_000, costUsd: 0.4, capUsd: 2 });
  });

  it('keeps the fallback when main has no answer, and unsubscribes on unmount', async () => {
    const bridge = createMockBridge({ fail: { 'usage.today': 'NOT_IMPLEMENTED' } });
    const { result, unmount } = renderHook(() => useTodayUsage(bridge, FALLBACK));
    await waitFor(() => expect(bridge.usageListenerCount()).toBe(1));
    expect(result.current).toBe(FALLBACK);
    unmount();
    expect(bridge.usageListenerCount()).toBe(0);
  });

  it('a push that lands before the first answer is not overwritten by that older answer', async () => {
    const bridge = createMockBridge({ delayMs: { 'usage.today': 30 } });
    const { result } = renderHook(() => useTodayUsage(bridge, FALLBACK));
    await waitFor(() => expect(bridge.usageListenerCount()).toBe(1));
    act(() => bridge.emitUsageUpdated({ tokens: 99, costUsd: 0.9, backgroundCostUsd: 0, capUsd: null }));
    await new Promise((r) => setTimeout(r, 60));
    expect(result.current).toEqual({ tokens: 99, costUsd: 0.9, capUsd: null });
  });

  it('works with an older preload that has no usage channel', () => {
    const old: MajarraBridge = { channels: BRIDGE_CHANNELS, invoke: async () => ({ ok: false }) };
    const { result } = renderHook(() => useTodayUsage(old, FALLBACK));
    expect(result.current).toBe(FALLBACK);
  });
});

describe('header Today KPI in the app', () => {
  it('shows the ledger numbers from the bridge and refreshes on usage.updated', async () => {
    const bridge = createMockBridge();
    render(
      <I18nProvider locale="en">
        <App bridge={bridge} galaxy={EMPTY_GALAXY} />
      </I18nProvider>,
    );
    const kpi = screen.getByRole('group', { name: 'Today' });
    expect(await within(kpi).findByText('$0.31')).toBeInTheDocument();
    act(() => bridge.emitUsageUpdated({ tokens: 20_000, costUsd: 1.9, backgroundCostUsd: 0.02, capUsd: 2 }));
    // STYLE.md §5: the figure rolls to the new total, then rests on it.
    expect(await within(kpi).findByText('$1.90')).toBeInTheDocument();
    expect(within(kpi).getByText(/near the cap/i)).toBeInTheDocument();
    act(() => bridge.emitUsageUpdated({ tokens: 20_000, costUsd: 1.9, backgroundCostUsd: 0.02, capUsd: null }));
    expect(within(kpi).queryByText(/near the cap/i)).toBeNull();
    expect(kpi).not.toHaveAttribute('data-near-cap');
  });

  it('the dev mock answers the same numbers the sample galaxy shows', () => {
    expect(SAMPLE_GALAXY.today).toEqual({
      tokens: SAMPLE_USAGE_TODAY.tokens,
      costUsd: SAMPLE_USAGE_TODAY.costUsd,
      capUsd: SAMPLE_USAGE_TODAY.capUsd,
    });
  });
});
