/**
 * Plan value (2026-12-17): plan usage at API list prices per account and model, the plan's own
 * monthly price, Refresh prices with a living progress bar, and figures that roll up.
 */
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MajarraBridge } from '../src/bridge';
import { createMockBridge, SAMPLE_PLAN_VALUE_ACCOUNTS, type MockBridgeOptions } from '../src/mockBridge';
import { ReducedMotionProvider } from '../src/motion/reducedMotion';
import { PlanValueBlock } from '../src/usage/PlanValueBlock';
import { parseMonthlyPrice, readPlanValue, readRefresh } from '../src/usage/planValue';
import { COUNT_UP_MS } from '../src/usage/useCountUp';
import en from '../src/i18n/en.json';

function renderBlock(bridge: MajarraBridge, opts: { reduced?: boolean } = {}) {
  return render(
    <ReducedMotionProvider reduced={opts.reduced ?? true}>
        <main>
          <PlanValueBlock bridge={bridge} />
        </main>
      </ReducedMotionProvider>,
  );
}

const mock = (options: MockBridgeOptions = {}) => createMockBridge(options);
/** A mock whose invoke can be watched (the bridge itself is frozen). */
function watched(options: MockBridgeOptions = {}) {
  const base = mock(options);
  const invoke = vi.fn(base.invoke);
  return { bridge: { ...base, invoke } as MajarraBridge, invoke };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('plan value readers', () => {
  const answer = {
    month: '2026-12',
    from: '2026-12-01',
    to: '2026-12-17',
    source: { kind: 'pinned', name: 'litellm 1.113.3', date: '2026-12-12' },
    accounts: SAMPLE_PLAN_VALUE_ACCOUNTS,
  };

  it('read the month field by field and drop anything off it', () => {
    expect(readPlanValue(answer)?.accounts).toHaveLength(2);
    const [first] = SAMPLE_PLAN_VALUE_ACCOUNTS as Record<string, unknown>[];
    const model = (first?.models as Record<string, unknown>[])[0];
    for (const bad of [
      { ...answer, extra: 1 },
      { ...answer, source: { ...answer.source, kind: 'web' } },
      { ...answer, accounts: [{ ...first, listUsd: -1 }] },
      { ...answer, accounts: [{ ...first, engine: 'Claude Code' }] },
      // A model half priced is neither priced nor unpriced: refused, never read as $0.
      { ...answer, accounts: [{ ...first, models: [{ ...model, inputUsd: null }] }] },
      null,
    ]) {
      expect(readPlanValue(bad)).toBeNull();
    }
  });

  it('read a refresh answer, success or reason', () => {
    expect(readRefresh({ ok: false, reason: 'tooLarge' })).toEqual({ ok: false, reason: 'tooLarge' });
    expect(readRefresh({ ok: false, reason: 'boom' })).toBeNull();
    expect(readRefresh({ ok: true, source: answer.source, changes: [], changedCount: 0, addedCount: 0, modelCount: 3, url: 'x' })).toBeNull();
  });

  it('take a typed monthly price as a plain amount only', () => {
    expect(parseMonthlyPrice('')).toBeNull();
    expect(parseMonthlyPrice(' $200 ')).toBe(200);
    expect(parseMonthlyPrice('19.99')).toBe(19.99);
    expect(parseMonthlyPrice('1,000')).toBe(1000);
    for (const bad of ['abc', '-5', '1.234', '1e3', '200000']) expect(parseMonthlyPrice(bad)).toBeUndefined();
  });
});

describe('PlanValueBlock', () => {
  it('says it counts only Majarra runs, labels the figures as an estimate with source and date, and splits each model by kind', async () => {
    renderBlock(mock());
    expect(await screen.findByText(en.planValueOnlyMajarra)).toBeTruthy();
    expect(screen.getByText(/Estimate\. Prices: litellm 1\.113\.3 list built into Majarra/)).toBeTruthy();
    expect(screen.getByText('At API prices this month\'s usage would cost ≈$581.60.')).toBeTruthy();
    const table = screen.getByRole('region', { name: 'Claude Code: tokens by model at API prices' });
    const opus = within(table).getByRole('row', { name: /claude-opus-5-5/ });
    expect(within(opus).getByText('$73.60')).toBeTruthy();
    expect(within(opus).getByText('$202.00')).toBeTruthy();
    expect(within(opus).getByText('1,010,000,000 tokens')).toBeTruthy();
    // A model no list names shows a dash and its tokens are counted apart, never $0.
    const codex = screen.getByRole('region', { name: 'Codex: tokens by model at API prices' });
    const mini = within(codex).getByRole('row', { name: /codex-mini-preview/ });
    expect(within(mini).getByText(en.planValueNoPrice)).toBeInTheDocument();
    expect(mini.textContent).not.toContain('$');
    expect(screen.getByText('120,000 tokens from models no price list names are left out.')).toBeTruthy();
  });

  it('keeps the plan price the person types and shows it next to the API value', async () => {
    const user = userEvent.setup();
    const { bridge, invoke } = watched();
    renderBlock(bridge);
    const claude = (await screen.findByText('Claude Code')).closest('article') as HTMLElement;
    await user.click(within(claude).getByRole('button', { name: en.planValueAddPrice }));
    await user.type(within(claude).getByLabelText(en.planValueNameLabel), 'Max');
    await user.type(within(claude).getByLabelText(en.planValuePriceLabel), 'abc');
    await user.click(within(claude).getByRole('button', { name: en.planValueSave }));
    expect(within(claude).getByRole('alert').textContent).toBe(en.planValuePriceInvalid);
    await user.clear(within(claude).getByLabelText(en.planValuePriceLabel));
    await user.type(within(claude).getByLabelText(en.planValuePriceLabel), '200');
    await user.click(within(claude).getByRole('button', { name: en.planValueSave }));
    expect(invoke).toHaveBeenCalledWith('usage.setPlanPrice', { engine: 'claude', planName: 'Max', monthlyUsd: 200 });
    await waitFor(() => expect(within(claude).getByText(/Your ⁨Max⁩: \$200\.00 this month\./)).toBeTruthy());
    expect(within(claude).getByText('At API prices the same usage would cost ≈$581.60.')).toBeTruthy();
    expect(within(claude).getByText('That is 2.9× what the plan costs.')).toBeTruthy();
  });

  it('fetches nothing until Refresh prices is pressed, shows a living progress, then what changed', async () => {
    const user = userEvent.setup();
    const { bridge, invoke } = watched({ delayMs: { 'usage.refreshPrices': 500 } });
    const { container } = renderBlock(bridge, { reduced: false });
    await screen.findByText('Claude Code');
    expect(invoke.mock.calls.some(([c]) => c === 'usage.refreshPrices')).toBe(false);
    await user.click(screen.getByRole('button', { name: en.planValueRefresh }));
    expect(container.querySelector('.plan-value-progress-bar')).toBeTruthy();
    expect(screen.getByRole('button', { name: en.planValueRefresh })).toHaveProperty('disabled', true);
    expect(await screen.findByText(/Prices refreshed \(.*\): 1 changed, 4 new\./)).toBeTruthy();
    expect(screen.getByText(/input \$3\.00 \(was \$4\.00\), output \$15\.00 \(was \$20\.00\) per million tokens/)).toBeTruthy();
    await waitFor(() => expect(screen.getByText(/Prices: models\.dev, refreshed/)).toBeTruthy());
    expect(container.querySelector('.plan-value')?.getAttribute('data-motion')).toBe('live');
  });

  it('keeps the old list and says so when the refresh fails', async () => {
    const user = userEvent.setup();
    renderBlock(mock({ planValue: { refresh: { ok: false, reason: 'network' } } }));
    await screen.findByText('Claude Code');
    await user.click(screen.getByRole('button', { name: en.planValueRefresh }));
    expect((await screen.findByRole('alert')).textContent).toBe(en.planValueRefreshNetwork);
    expect(screen.getByText(/litellm 1\.113\.3 list built into Majarra/)).toBeTruthy();
  });

  it('stays out of the way with an older main', async () => {
    const { container } = renderBlock(mock({ fail: { 'usage.planValue': 'NOT_IMPLEMENTED' } }));
    await waitFor(() => expect(container.querySelector('.plan-value')).toBeNull());
  });

  it('names the source line and the refresh button', async () => {
    renderBlock(mock(), {});
    expect(await screen.findByText(en.planValueOnlyMajarra)).toBeTruthy();
    expect(screen.getByRole('button', { name: en.planValueRefresh })).toBeTruthy();
  });

  it('rolls the figures up from zero, and shows them at once under reduced motion', async () => {
    // Frames queue like the browser's: a cancelled frame never runs, so a render that restarts the
    // roll (the figures arriving in two steps on a slow machine) can't leave an old frame behind.
    let frames = new Map<number, FrameRequestCallback>();
    let next = 0;
    vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => {
      next += 1;
      frames.set(next, cb);
      return next;
    });
    vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation((id) => {
      frames.delete(id);
    });
    const run = (at: number) =>
      act(() => {
        const now = [...frames.values()];
        frames = new Map();
        for (const f of now) f(at);
      });
    renderBlock(mock(), { reduced: false });
    const claude = (await screen.findByText('Claude Code')).closest('article') as HTMLElement;
    const line = () => claude.querySelector('.plan-value-api')?.textContent ?? '';
    const final = 'At API prices this month\'s usage would cost ≈$581.60.';
    // The text is on the page a moment before React starts the roll, and the loop below never lets it catch up.
    await waitFor(() => expect(frames.size).toBeGreaterThan(0));
    run(0);
    expect(line()).toContain('≈$0.00.');
    // On a slow machine the figures can arrive in two steps, and each restarts the roll, so step the
    // clock until it lands and check that it passed through figures in between on the way.
    const seen: string[] = [];
    for (let at = 50; at <= 10 * COUNT_UP_MS && line() !== final; at += 50) {
      run(at);
      seen.push(line());
    }
    expect(line()).toBe(final);
    expect(seen.some((l) => !l.includes('≈$0.00.') && !l.includes('$581.60'))).toBe(true);
    vi.restoreAllMocks();
  });
});
