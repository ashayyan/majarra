import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { readUsageToday } from '../src/bridge';
import { replyChips } from '../src/chat/replyMeta';
import type { TodayUsage } from '../src/galaxy/model';
import { I18nProvider } from '../src/i18n';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import { TodayKpi } from '../src/shell/TodayKpi';
import { readUsageDay, readUsageRun, type UsageRun } from '../src/usage/api';
import { enginePlanUnitsLines, planUnitsText } from '../src/usage/format';
import { sampleUsage } from '../src/usage/sampleUsage';
import { UsageScreen } from '../src/usage/UsageScreen';

// P3-B11: a cost shows how far it can be trusted. An estimate carries a mark, a run with no cost
// reads "not reported" (never $0), and plan units show in their own words, never as dollars.

const NOW = new Date();
const IDS = SAMPLE_THREADS.map((t) => t.id);
const base = Object.values(sampleUsage(IDS, NOW).runs).flat()[0] as UsageRun;

describe('cost status readers', () => {
  it('read the status and plan units, and work them out for an older main', () => {
    const older: Record<string, unknown> = { ...base, costUsd: 0.2, costSource: 'otel' };
    delete older.costStatus;
    delete older.planUnits;
    expect(readUsageRun(older)).toMatchObject({ costStatus: 'estimated', planUnits: [] });
    expect(readUsageRun({ ...older, costUsd: null, costSource: null })?.costStatus).toBe('unknown');
    expect(readUsageRun({ ...older, costSource: 'result' })?.costStatus).toBe('reported');
    const units = [{ unit: 'premium_request', amount: 3 }];
    expect(readUsageRun({ ...base, costUsd: null, costSource: null, costStatus: 'unknown', planUnits: units })?.planUnits).toEqual(units);
  });

  it('drop a status that contradicts the cost, and units it does not know', () => {
    expect(readUsageRun({ ...base, costUsd: 0.1, costStatus: 'unknown' })).toBeNull();
    expect(readUsageRun({ ...base, costUsd: null, costStatus: 'reported' })).toBeNull();
    expect(readUsageRun({ ...base, costStatus: 'guess' })).toBeNull();
    expect(readUsageRun({ ...base, planUnits: [{ unit: 'tokens', amount: 1 }] })).toBeNull();
    expect(readUsageRun({ ...base, planUnits: [{ unit: 'acu', amount: -1 }] })).toBeNull();
    // P5-B5: a list price only for a run with no cost of its own.
    const uncosted = { ...base, costUsd: null, costSource: null, otelCostUsd: null, costStatus: 'unknown', planUnits: [] };
    expect(readUsageRun({ ...uncosted, listPriceUsd: 0.4 })?.listPriceUsd).toBe(0.4);
    expect(readUsageRun(uncosted)?.listPriceUsd).toBeNull();
    expect(readUsageRun({ ...base, costUsd: 0.1, listPriceUsd: 0.4 })).toBeNull();
    expect(readUsageRun({ ...uncosted, listPriceUsd: '0.4' })).toBeNull();
  });

  it('read the day and today flags, and refuse them off-shape', () => {
    const day = sampleUsage(IDS, NOW).daily(1)[0];
    expect(readUsageDay({ ...day, costEstimated: true, uncostedRuns: 2 })).toMatchObject({ costEstimated: true, uncostedRuns: 2 });
    const older: Record<string, unknown> = { ...day };
    delete older.costEstimated;
    delete older.uncostedRuns;
    expect(readUsageDay(older)).toMatchObject({ costEstimated: false, uncostedRuns: 0 });
    expect(readUsageDay({ ...day, uncostedRuns: -1 })).toBeNull();

    const today = { tokens: 1, costUsd: 0.5, backgroundCostUsd: 0, capUsd: null };
    expect(readUsageToday(today)).toEqual({ tokens: 1, costUsd: 0.5, capUsd: null });
    const full = { ...today, costEstimated: true, uncostedRuns: 1, planUnits: [{ engine: 'copilot', unit: 'premium_request', amount: 2 }] };
    expect(readUsageToday(full)).toEqual({
      tokens: 1,
      costUsd: 0.5,
      capUsd: null,
      costEstimated: true,
      uncostedRuns: 1,
      planUnits: [{ engine: 'copilot', unit: 'premium_request', amount: 2 }],
    });
    expect(readUsageToday({ ...today, listPriceUsd: 2.25, listPricedRuns: 1 })).toEqual({
      tokens: 1,
      costUsd: 0.5,
      capUsd: null,
      listPriceUsd: 2.25,
      listPricedRuns: 1,
    });
    // P5-B5: a list price comes with its run count, or not at all.
    expect(readUsageToday({ ...today, listPriceUsd: 2.25 })).toBeNull();
    expect(readUsageToday({ ...today, listPriceUsd: -1, listPricedRuns: 1 })).toBeNull();
    expect(readUsageToday({ ...today, costEstimated: 'yes' })).toBeNull();
    expect(readUsageToday({ ...today, planUnits: [{ engine: '', unit: 'acu', amount: 1 }] })).toBeNull();
  });
});

describe('cost status on screen', () => {
  it('marks an estimated reply cost, and labels it as one', () => {
    const [chip] = replyChips({ costUsd: 0.042, costEstimated: true }, 'en');
    expect(chip).toEqual({ kind: 'cost', text: '≈$0.042', label: 'Estimated cost' });
    expect(replyChips({ costUsd: 0.042 }, 'en')[0]?.text).toBe('$0.042');
  });

  it('writes plan units in words with Latin digits in both languages', () => {
    expect(planUnitsText([{ unit: 'premium_request', amount: 3 }, { unit: 'acu', amount: 1.5 }], 'en')).toBe('Premium requests 3 · ACUs 1.5');
    expect(planUnitsText([{ unit: 'credit', amount: 1250 }], 'ar')).toBe('الأرصدة 1,250');
    expect(enginePlanUnitsLines([{ engine: 'copilot', unit: 'premium_request', amount: 0.333 }], 'en')).toEqual(['Premium requests (copilot) 0.33']);
  });

  it('the header marks a total with estimates in it', () => {
    const today: TodayUsage = { tokens: 10, costUsd: 0.5, capUsd: null, costEstimated: true };
    const { container } = render(
      <I18nProvider locale="en">
        <TodayKpi today={today} />
      </I18nProvider>,
    );
    const cost = container.querySelector('[data-cost-estimated]');
    expect(cost?.textContent).toBe('≈$0.50');
    expect(screen.getByText('Part of this total is an estimate.')).toBeTruthy();
  });

  it('the usage screen shows each run as reported, estimated or not reported, with its plan units', async () => {
    const thread = IDS[0] ?? '';
    const at = new Date(NOW.getTime() - 60_000).toISOString();
    const runs: UsageRun[] = [
      { ...base, runId: 'billed', startedAt: at, costUsd: 0.25, costSource: 'result', costStatus: 'reported', planUnits: [] },
      { ...base, runId: 'guess', startedAt: at, costUsd: 0.1, costSource: 'otel', costStatus: 'estimated', planUnits: [] },
      {
        ...base,
        runId: 'copilot',
        startedAt: at,
        costUsd: null,
        costSource: null,
        otelCostUsd: null,
        costStatus: 'unknown',
        planUnits: [{ unit: 'premium_request', amount: 2 }],
      },
    ];
    const sample = sampleUsage(IDS, NOW);
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, usage: { runs: { [thread]: runs }, daily: sample.daily } });
    const today: TodayUsage = {
      tokens: 100,
      costUsd: 0.35,
      capUsd: null,
      costEstimated: true,
      uncostedRuns: 1,
      planUnits: [{ engine: 'copilot', unit: 'premium_request', amount: 2 }],
    };
    const { container } = render(
      <I18nProvider locale="en">
        <main>
          <UsageScreen bridge={bridge} today={today} onClose={() => {}} />
        </main>
      </I18nProvider>,
    );
    await screen.findByText('Runs today with no cost reported: 1. They are not in this total.');
    expect(container.querySelector('.usage-stat--main [data-cost-estimated]')?.textContent).toBe('≈$0.35');
    expect(within(container.querySelector('[data-plan-units]') as HTMLElement).getByText('Premium requests (copilot) 2')).toBeTruthy();

    const cells = await within(container).findAllByText((_, el) => el?.hasAttribute('data-cost-status') === true);
    const byStatus = Object.fromEntries(cells.map((c) => [c.getAttribute('data-cost-status'), c.textContent]));
    expect(byStatus['reported']).toBe('$0.25');
    expect(byStatus['estimated']).toBe('≈$0.10 estimate');
    expect(byStatus['unknown']).toContain('Not reported');
    expect(byStatus['unknown']).toContain('Premium requests 2');
    expect(byStatus['unknown']).not.toContain('$');
  });

  it('shows what uncosted runs would cost at list price, apart from the total (P5-B5)', async () => {
    const thread = IDS[0] ?? '';
    const at = new Date(NOW.getTime() - 60_000).toISOString();
    const runs: UsageRun[] = [
      { ...base, runId: 'codex', startedAt: at, costUsd: null, costSource: null, otelCostUsd: null, costStatus: 'unknown', planUnits: [], listPriceUsd: 2.25 },
    ];
    const sample = sampleUsage(IDS, NOW);
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, usage: { runs: { [thread]: runs }, daily: sample.daily } });
    const today: TodayUsage = { tokens: 100, costUsd: 0, capUsd: null, uncostedRuns: 1, listPriceUsd: 2.25, listPricedRuns: 1 };
    for (const [locale, note, cell] of [
      ['en', 'At list prices, 1 of those runs would cost about $2.25. That is not a bill: plans charge per month.', 'about $2.25 at list price'],
      ['ar', 'بالأسعار المعلنة، تكلّف 1 من هذه التشغيلات نحو $2.25. هذه ليست فاتورة، فالاشتراكات تُحاسَب شهريًا.', 'نحو $2.25 بالسعر المعلن'],
    ] as const) {
      const { container, unmount } = render(
        <I18nProvider locale={locale}>
          <main>
            <UsageScreen bridge={bridge} today={today} onClose={() => {}} />
          </main>
        </I18nProvider>,
      );
      expect((await within(container).findByText(note)).hasAttribute('data-list-price')).toBe(true);
      // The total stays what was billed.
      expect(container.querySelector('.usage-stat--main')?.textContent).not.toContain('2.25');
      const cell2 = await within(container).findByText(cell);
      expect(cell2.closest('[data-cost-status]')?.getAttribute('data-cost-status')).toBe('unknown');
      unmount();
    }
  });
});
