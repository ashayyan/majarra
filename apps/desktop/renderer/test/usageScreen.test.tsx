import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { App } from '../src/App';
import type { MajarraBridge } from '../src/bridge';
import type { TodayUsage } from '../src/galaxy/model';
import { I18nProvider, type Locale } from '../src/i18n';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';
import { fetchRecentRuns, readUsageDay, readUsageRun, type UsageRun } from '../src/usage/api';
import type { UsagePlanView } from '../src/usage/plans';
import { sampleUsage } from '../src/usage/sampleUsage';
import { runSpeed } from '../src/usage/format';
import { formatRate } from '../src/chat/speed';
import { UsageScreen } from '../src/usage/UsageScreen';

// P1-F3: the usage screen. A fixed "now" keeps the sample ledger the same on every run.
const NOW = new Date(2026, 11, 11, 18, 30);
const IDS = SAMPLE_THREADS.map((t) => t.id);
const TODAY: TodayUsage = { tokens: 82_778, costUsd: 0.092, capUsd: 2 };

function sampleBridge(extra: Parameters<typeof createMockBridge>[0] = {}): MockBridge {
  return createMockBridge({ threads: SAMPLE_THREADS, usage: sampleUsage(IDS, NOW), ...extra });
}

function renderScreen(bridge: MajarraBridge, locale: Locale = 'en', onClose = vi.fn(), today: TodayUsage = TODAY) {
  const utils = render(
    <I18nProvider locale={locale}>
      <main>
        <UsageScreen bridge={bridge} today={today} onClose={onClose} />
      </main>
    </I18nProvider>,
  );
  return { ...utils, onClose };
}

const chart = () => screen.getByRole('figure', { name: 'Last 14 days' });
const bars = () => [...chart().querySelectorAll<HTMLElement>('.usage-bar-btn')];

describe('usage readers', () => {
  const run = sampleUsage(IDS, NOW).runs[IDS[1] ?? '']?.[0] as UsageRun;

  it('accept the ledger shapes and drop anything off them', () => {
    expect(readUsageRun(run)).toEqual(run);
    for (const bad of [{ ...run, reconciliation: 'maybe' }, { ...run, inputTokens: -1 }, { ...run, costUsd: '1' }, null]) {
      expect(readUsageRun(bad)).toBeNull();
    }
    const day = sampleUsage(IDS, NOW).daily(1)[0];
    expect(readUsageDay(day)).toEqual(day);
    expect(readUsageDay({ ...day, day: '11/12/2026' })).toBeNull();
  });

  it("read each run's own bot, so a room's runs name their members (P2-Q1)", async () => {
    const older: Record<string, unknown> = { ...run };
    delete older.botId;
    expect(readUsageRun(older)).toEqual({ ...run, botId: null });
    expect(readUsageRun({ ...run, botId: 'bot-1' })?.botId).toBe('bot-1');
    for (const bad of ['', 7, 'x'.repeat(129)]) expect(readUsageRun({ ...run, botId: bad })).toBeNull();

    const roomThread = { id: 'room-thread', title: 'Plan the launch', botId: null, roomId: 'room-1', createdAt: 'a', updatedAt: 'a' };
    const botThread = { id: 'bot-thread', title: 'Notes', botId: 'b2', roomId: null, createdAt: 'a', updatedAt: 'a' };
    const runsOf: Record<string, unknown[]> = {
      'room-thread': [
        { ...run, runId: 'r1', startedAt: '2026-12-11T10:00:00.000Z', botId: 'b1', costUsd: 0.02 },
        { ...run, runId: 'r2', startedAt: '2026-12-11T10:00:01.000Z', botId: 'b2', costUsd: 0.03 },
      ],
      'bot-thread': [{ ...run, runId: 'r3', startedAt: '2026-12-11T09:00:00.000Z', botId: null }],
    };
    const bots = [
      { id: 'b1', name: 'العام' },
      { id: 'b2', name: 'Researcher' },
    ].map((b) => ({ ...b, avatar: 'sky', rolePrompt: '', description: '', engine: 'claude', model: null, approvalLevel: 'ask_risky', budgetDaily: null, tone: null, createdAt: 'a', updatedAt: 'a' }));
    const bridge = {
      channels: [],
      invoke: vi.fn(async (channel: string, payload: { threadId?: string }) => {
        if (channel === 'thread.list') return { ok: true, data: [roomThread, botThread] };
        if (channel === 'bot.list') return { ok: true, data: { bots } };
        if (channel === 'usage.runs') return { ok: true, data: { runs: runsOf[payload.threadId ?? ''] ?? [] } };
        return { ok: false, error: { code: 'NOT_IMPLEMENTED' } };
      }),
    } as unknown as MajarraBridge;
    const views = await fetchRecentRuns(bridge);
    expect(views?.map((v) => [v.runId, v.botName, v.costUsd])).toEqual([
      ['r2', 'Researcher', 0.03],
      ['r1', 'العام', 0.02],
      ['r3', 'Researcher', run.costUsd],
    ]);
  });
});

describe('UsageScreen', () => {
  it('leads with today in display figures: cost at 36 px, tokens and runs at 24 px, then the cap meter', async () => {
    renderScreen(sampleBridge());
    const today = await screen.findByRole('group', { name: 'Today' });
    expect(within(today).getByText('$0.09')).toHaveClass('num-display', 'num-display--main');
    expect(within(today).getByText('82.8K')).toHaveClass('num-display--secondary');
    expect(within(today).getByText('3')).toHaveClass('num-display--secondary');
    const meter = within(today).getByRole('meter', { name: 'Daily cap' });
    expect(meter).toHaveAttribute('aria-valuenow', '5');
    expect(meter).toHaveAttribute('aria-valuetext', '5% of the $2.00 cap');
  });

  it('says there is no cap in words when none is set', async () => {
    renderScreen(sampleBridge(), 'en', vi.fn(), { ...TODAY, capUsd: null });
    const today = await screen.findByRole('group', { name: 'Today' });
    expect(within(today).queryByRole('meter')).toBeNull();
    expect(within(today).getByText('No daily cap yet. Spending is counted, never stopped.')).toBeInTheDocument();
  });

  it('says what is left today in words, only when the figure is exact', async () => {
    renderScreen(sampleBridge());
    const today = await screen.findByRole('group', { name: 'Today' });
    expect(within(today).getByText('$1.91 left today')).toHaveClass('usage-balance');
  });

  it('says the limit was reached at or over the cap, including a zero cap', async () => {
    for (const costUsd of [0, 2, 2.5]) {
      const { unmount } = renderScreen(sampleBridge(), 'en', vi.fn(), { tokens: 0, costUsd, capUsd: costUsd === 0 ? 0 : 2 });
      const today = await screen.findByRole('group', { name: 'Today' });
      expect(within(today).getByText('Daily limit reached')).toHaveClass('usage-balance');
      unmount();
    }
  });

  it('hides the left-today claim when part of the spend is estimated or uncosted', async () => {
    for (const extra of [{ costEstimated: true }, { uncostedRuns: 2 }]) {
      const { unmount } = renderScreen(sampleBridge(), 'en', vi.fn(), { ...TODAY, ...extra });
      const today = await screen.findByRole('group', { name: 'Today' });
      expect(within(today).queryByText(/left today/)).toBeNull();
      unmount();
    }
  });

  it('draws 14 day bars, today picked, with the takeaway as the chart description', async () => {
    renderScreen(sampleBridge());
    const figure = await screen.findByRole('figure', { name: 'Last 14 days' });
    expect(figure).toHaveAccessibleDescription(/^Cost over the last 14 days: \$1\.00 in total\. Most on Wed 9 Dec: \$0\.17\. Today: \$0\.09\.$/);
    const days = bars();
    expect(days).toHaveLength(14);
    const today = days.at(-1);
    expect(today).toHaveAttribute('aria-pressed', 'true');
    expect(today).toHaveAccessibleName('Fri 11 Dec: $0.092, 82,778 tokens, 3 runs');
    expect(days.filter((b) => b.getAttribute('aria-pressed') === 'true')).toHaveLength(1);
    // Bars stand in whole 4 px art pixels.
    for (const slot of figure.querySelectorAll<HTMLElement>('.usage-bar-slot')) {
      expect(Number.parseInt(slot.style.getPropertyValue('--h'), 10) % 4).toBe(0);
    }
  });

  it('switches the bars to tokens; the numbers table holds every day', async () => {
    const user = userEvent.setup();
    renderScreen(sampleBridge());
    const figure = await screen.findByRole('figure', { name: 'Last 14 days' });
    await user.click(within(figure).getByRole('button', { name: 'Tokens' }));
    expect(within(figure).getByRole('button', { name: 'Tokens' })).toHaveAttribute('aria-pressed', 'true');
    expect(figure).toHaveAccessibleDescription(/^Tokens over the last 14 days: /);
    const table = within(figure).getByRole('table', { hidden: true });
    expect(within(table).getAllByRole('row', { hidden: true })).toHaveLength(15);
  });

  it("lists the picked day's runs as a table, with the cross-check in words", async () => {
    const user = userEvent.setup();
    renderScreen(sampleBridge());
    const runs = await screen.findByRole('table', { name: 'Runs on Fri 11 Dec' });
    const heads = within(runs).getAllByRole('columnheader').map((h) => h.textContent);
    expect(heads).toEqual(['Time', 'Conversation', 'Model', 'Input', 'Output', 'Cache read', 'Cache write', 'Cost', 'Check']);
    const rows = within(runs).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    // Newest first; the thread title is the row header.
    expect(within(rows[0] as HTMLElement).getByRole('rowheader')).toHaveTextContent('Fix CI on Windows runner');
    expect(within(rows[0] as HTMLElement).getByText('Match')).toHaveAttribute('title', "OTel's cost agrees with the run's own result, within 2%.");

    // Another day: the table follows.
    const wed = bars().find((b) => b.getAttribute('aria-label')?.startsWith('Wed 9 Dec'));
    await user.click(wed as HTMLElement);
    expect(wed).toHaveAttribute('aria-pressed', 'true');
    const other = screen.getByRole('table', { name: 'Runs on Wed 9 Dec' });
    expect(within(other).getAllByRole('row')).toHaveLength(7);
  });

  it('gives each finished run its writing speed under its output, and the rest none (P11-F4)', async () => {
    const all = Object.values(sampleUsage(IDS, NOW).runs).flat();
    renderScreen(sampleBridge());
    const runs = await screen.findByRole('table', { name: 'Runs on Fri 11 Dec' });
    const outputCol = within(runs).getAllByRole('columnheader').findIndex((h) => h.textContent === 'Output');
    let shown = 0;
    for (const row of within(runs).getAllByRole('row').slice(1)) {
      const started = row.querySelector('time')?.getAttribute('dateTime');
      const run = all.find((r) => r.startedAt === started);
      if (!run) throw new Error('no run for row');
      const cell = row.querySelectorAll('th, td')[outputCol] as HTMLElement;
      const line = cell.querySelector('.usage-run-speed');
      const speed = runSpeed(run);
      if (speed === null) expect(line).toBeNull();
      else {
        shown += 1;
        expect(line).toHaveTextContent(`${formatRate(speed)} tok/s`);
        expect(line).toHaveAttribute('title', 'Output tokens per second over the whole run, tools included');
      }
    }
    expect(shown).toBeGreaterThan(0);
  });

  it('works out a run speed only for a finished run of a second or more that wrote something', () => {
    const run = { startedAt: '2026-12-11T10:00:00.000Z', endedAt: '2026-12-11T10:00:04.000Z', status: 'done' as const, outputTokens: 200 };
    expect(runSpeed(run)).toBe(50);
    expect(runSpeed({ ...run, endedAt: null })).toBeNull();
    expect(runSpeed({ ...run, status: 'cancelled' })).toBeNull();
    expect(runSpeed({ ...run, outputTokens: 0 })).toBeNull();
    expect(runSpeed({ ...run, endedAt: '2026-12-11T10:00:00.900Z' })).toBeNull();
    expect(runSpeed({ ...run, endedAt: 'not a time' })).toBeNull();
  });

  it('explains all four checks in a legend', async () => {
    renderScreen(sampleBridge());
    const legend = await screen.findByRole('region', { name: 'How each run is checked' });
    for (const word of ['Match', 'Mismatch', 'Result only', 'OTel only']) {
      expect(within(legend).getByText(word)).toBeInTheDocument();
    }
  });

  it('says a quiet day had no runs', async () => {
    const user = userEvent.setup();
    renderScreen(sampleBridge());
    await screen.findByRole('figure', { name: 'Last 14 days' });
    const quiet = bars().find((b) => b.getAttribute('aria-label')?.includes(', 0 runs'));
    await user.click(quiet as HTMLElement);
    expect(screen.getByText(/^No runs on .+\. Pick another day above\.$/)).toBeInTheDocument();
  });

  it('shows Suhail and one sentence when nothing was counted yet', async () => {
    renderScreen(createMockBridge({ threads: SAMPLE_THREADS }));
    expect(await screen.findByRole('heading', { name: 'No runs counted yet.' })).toBeInTheDocument();
    expect(screen.queryByRole('figure')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('says when the ledger cannot be read, and tries again', async () => {
    const user = userEvent.setup();
    const inner = sampleBridge();
    let failDaily = true;
    const bridge: MajarraBridge = {
      channels: inner.channels,
      invoke: (channel, payload) =>
        channel === 'usage.daily' && failDaily
          ? Promise.resolve({ ok: false, error: { code: 'INTERNAL', message: 'x' } })
          : inner.invoke(channel, payload),
    };
    renderScreen(bridge);
    expect(await screen.findByRole('alert')).toHaveTextContent("I couldn't read the usage ledger. Try again in a moment.");
    failDaily = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('figure', { name: 'Last 14 days' })).toBeInTheDocument();
  });

  it('reads the ledger again after a usage.updated push', async () => {
    const inner = sampleBridge();
    const calls: string[] = [];
    const bridge: MajarraBridge = {
      channels: inner.channels,
      invoke: (channel, payload) => {
        calls.push(channel);
        return inner.invoke(channel, payload);
      },
      onUsageUpdated: (listener) => inner.onUsageUpdated(listener),
    };
    renderScreen(bridge);
    await screen.findByRole('figure', { name: 'Last 14 days' });
    const before = calls.filter((c) => c === 'usage.daily').length;
    act(() => inner.emitUsageUpdated({ tokens: 1, costUsd: 0.1, backgroundCostUsd: 0, capUsd: 2 }));
    await waitFor(() => expect(calls.filter((c) => c === 'usage.daily').length).toBe(before + 1));
    expect(screen.getByRole('figure', { name: 'Last 14 days' })).toBeInTheDocument();
  });

  it('starts at its title and goes back on Esc or the back button', async () => {
    const user = userEvent.setup();
    const { onClose } = renderScreen(sampleBridge());
    expect(screen.getByRole('heading', { name: 'Usage', level: 2 })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Back to the conversation' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('is in Arabic with Latin digits', async () => {
    renderScreen(sampleBridge(), 'ar');
    const runs = await screen.findByRole('table', { name: /^تشغيلات الجمعة 11 ديسمبر$/ });
    expect(within(runs).getAllByText('متطابق').length).toBeGreaterThan(0);
    expect(runs.textContent).not.toMatch(/[٠-٩]/);
    expect(screen.getByRole('figure', { name: 'آخر 14 يومًا' })).toBeInTheDocument();
  });

  // Snapshot in both themes. The markup is the same in both (the themes differ only in CSS
  // tokens, checked in usageStyles.test.ts); the screenshots cover the pixels. Run times in
  // <time datetime> and React's generated ids depend on the machine, so they are left out.
  for (const theme of ['dark', 'light'] as const) {
    it(`matches the snapshot (${theme})`, async () => {
      document.documentElement.setAttribute('data-theme', theme);
      // P3-B12: plans whose lines do not depend on the clock: one out of room, one quiet.
      const at = NOW.getTime();
      const plans = (): UsagePlanView[] => [
        { engine: 'codex', usedPercent: 100, windowMins: 300, resetsAt: at + 3_600_000, reportedAt: at, limitedAt: at, limitedUntil: at + 3_600_000, full: true },
        { engine: 'claude', usedPercent: null, windowMins: null, resetsAt: null, reportedAt: null, limitedAt: null, limitedUntil: null, full: false },
      ];
      const { container } = renderScreen(sampleBridge({ usage: { ...sampleUsage(IDS, NOW), plans } }));
      await screen.findByRole('table', { name: 'Runs on Fri 11 Dec' });
      // P12-O4: the spend-by-bot section loads on its own; wait for it so the snapshot is stable.
      // Both sit in groups not shown at first, so they are found with hidden on.
      await screen.findByRole('group', { name: 'This week', hidden: true });
      await screen.findByText(/no limit seen lately/);
      // P5-F1: so is the trend.
      await screen.findByRole('figure', { name: 'Cost per day, last 30 days', hidden: true });
      // Plan value: wait for its figures to finish rolling up.
      await screen.findByText("At API prices this month's usage would cost ≈$581.60.", undefined, { timeout: 3000 });
      await screen.findByText('At API prices this month\'s usage would cost ≈$32.50.', undefined, { timeout: 3000 });
      for (const el of container.querySelectorAll('[datetime]')) el.removeAttribute('datetime');
      for (const attr of ['id', 'aria-labelledby', 'aria-describedby', 'aria-controls']) {
        for (const el of container.querySelectorAll(`[${attr}]`)) el.setAttribute(attr, 'x');
      }
      expect(document.documentElement).toHaveAttribute('data-theme', theme);
      expect(container.firstChild).toMatchSnapshot();
    });
  }
});

function Shell({ bridge }: { bridge: MockBridge | null }) {
  const [locale, setLocale] = useState<Locale>('en');
  return (
    <I18nProvider locale={locale} onLocaleChange={setLocale}>
      <App bridge={bridge} />
    </I18nProvider>
  );
}

describe('opening the usage screen', () => {
  it('opens from the header Today tile and goes back to the chat', async () => {
    const user = userEvent.setup();
    render(<Shell bridge={sampleBridge()} />);
    const open = await screen.findByRole('button', { name: 'Open usage' });
    expect(open.closest('[role="group"]')).toHaveAccessibleName('Today');
    await user.click(open);
    expect(await screen.findByRole('heading', { name: 'Usage', level: 2 })).toHaveFocus();
    expect(open).toHaveAttribute('aria-current', 'page');
    expect(document.querySelector('.shell')).toHaveAttribute('data-view', 'usage');
    // Esc here leaves the screen; it never cancels a run.
    expect(screen.getByRole('main')).not.toHaveAttribute('data-keymap-scope');
    await user.click(screen.getByRole('button', { name: 'Back to the conversation' }));
    expect(screen.queryByRole('heading', { name: 'Usage', level: 2 })).toBeNull();
    expect(screen.getByRole('main')).toHaveAttribute('data-keymap-scope', 'thread');
    expect(open).not.toHaveAttribute('aria-current');
  });

  it('opens from the command palette, in both languages', async () => {
    const user = userEvent.setup();
    render(<Shell bridge={sampleBridge()} />);
    await screen.findByRole('button', { name: 'Open usage' });
    fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', ctrlKey: true });
    const combo = within(screen.getByRole('dialog')).getByRole('combobox');
    await user.type(combo, 'الاستهلاك');
    expect(within(screen.getByRole('listbox')).getAllByRole('option')).toHaveLength(1);
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('heading', { name: 'Usage', level: 2 })).toBeInTheDocument();
  });

  it("a job notice for the chat it covers uncovers that chat and keeps its draft (P11-B2)", async () => {
    const user = userEvent.setup();
    const bridge = sampleBridge({ reply: 'manual' });
    render(<Shell bridge={bridge} />);
    const thread = SAMPLE_THREADS[0];
    if (!thread) throw new Error('no sample thread');
    await user.click(await screen.findByRole('button', { name: new RegExp(thread.title) }));
    const box = within(screen.getByRole('main')).getByRole('textbox', { name: 'Your message' });
    await user.type(box, 'keep this draft');
    await user.click(screen.getByRole('button', { name: 'Open usage' }));
    await screen.findByRole('heading', { name: 'Usage', level: 2 });
    act(() =>
      bridge.setJob({
        id: 'job-1',
        threadId: thread.id,
        goal: 'Ship the site',
        status: 'blocked',
        budgetUsd: null,
        block: { kind: 'decision', question: 'Blue or green?' },
        items: [],
        spentUsd: 0,
        spentEstimated: false,
        usage: { inputTokens: 0, outputTokens: 0, workMs: 0, runs: 0 },
        helpers: [],
        createdAt: '2026-12-11T08:00:00.000Z',
        updatedAt: new Date().toISOString(),
      }),
    );
    const notices = await screen.findByRole('region', { name: 'Job notices' });
    await user.click(within(notices).getByRole('button', { name: /Open/ }));
    expect(screen.queryByRole('heading', { name: 'Usage', level: 2 })).toBeNull();
    expect(within(screen.getByRole('main')).getByRole('textbox', { name: 'Your message' })).toHaveValue('keep this draft');
  });

  it('is not offered without the app bridge', async () => {
    render(<Shell bridge={null} />);
    expect(screen.getByRole('group', { name: 'Today' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open usage' })).toBeNull();
  });
});
describe('the picked day: receipt, narrowing and thread links', () => {
  it('the receipt reads the picked day and follows a new bar pick', async () => {
    const user = userEvent.setup();
    renderScreen(sampleBridge());
    const receipt = await screen.findByRole('region', { name: 'The picked day' });
    expect(receipt).toHaveTextContent('Fri 11 Dec');
    expect(receipt).toHaveTextContent('$0.092');
    await user.click(within(chart()).getByRole('button', { name: /^Wed 9 Dec:/ }));
    expect(await screen.findByRole('region', { name: 'The picked day' })).toHaveTextContent('Wed 9 Dec');
  });

  it("opens a run's real conversation and leaves a stale thread as plain text", async () => {
    const user = userEvent.setup();
    const opened: string[] = [];
    render(
      <I18nProvider locale="en">
        <main>
          <UsageScreen
            bridge={sampleBridge()}
            today={TODAY}
            onClose={() => {}}
            resolveThread={(id) => (id === IDS[1] ? () => opened.push(id) : undefined)}
          />
        </main>
      </I18nProvider>,
    );
    const runs = await screen.findByRole('table', { name: 'Runs on Fri 11 Dec' });
    await user.click(within(runs).getByRole('button', { name: 'Fix CI on Windows runner' }));
    expect(opened).toEqual([IDS[1]]);
    // The other threads resolve to nothing: their titles stay text, never a dead control.
    expect(within(runs).queryByRole('button', { name: 'خطة إطلاق النسخة الأولى' })).toBeNull();
    expect(within(runs).getByText('خطة إطلاق النسخة الأولى')).toBeInTheDocument();
  });

  it('narrows the day by bot, says so, and All restores the full day', async () => {
    const user = userEvent.setup();
    const usage = sampleUsage(IDS, NOW, ['7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a01', '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a02']);
    renderScreen(sampleBridge({ usage }));
    const runs = await screen.findByRole('table', { name: 'Runs on Fri 11 Dec' });
    const total = within(runs).getAllByRole('row').length;
    const filter = screen.getByRole('group', { name: 'Narrow the runs by bot' });
    await user.click(within(filter).getByRole('button', { name: 'General' }));
    expect(within(runs).getAllByRole('row').length).toBeLessThan(total);
    expect(screen.getByText(/of \d+ recent runs shown/)).toBeInTheDocument();
    await user.click(within(filter).getByRole('button', { name: 'All' }));
    expect(within(runs).getAllByRole('row').length).toBe(total);
    // Picking another day resets the narrowing: the table remounts per day.
    await user.click(within(filter).getByRole('button', { name: 'General' }));
    await user.click(within(chart()).getByRole('button', { name: /^Wed 9 Dec:/ }));
    await user.click(within(chart()).getByRole('button', { name: /^Fri 11 Dec:/ }));
    const fresh = screen.getByRole('group', { name: 'Narrow the runs by bot' });
    expect(within(fresh).getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('separates two bots that share a name, numbered and keyed by bot id', async () => {
    const user = userEvent.setup();
    const dupA = 'a1b2c3d4-1111-4a51-8b62-7c8d9e0f1a01';
    const dupB = 'a1b2c3d4-2222-4a51-8b62-7c8d9e0f1a02';
    const [b0, b1] = SAMPLE_BOTS;
    if (!b0 || !b1) throw new Error('need two sample bots');
    const usage = sampleUsage(IDS, NOW, [dupA, dupB]);
    const bridge = sampleBridge({
      usage,
      bots: [
        { ...b0, id: dupA, name: 'Twin' },
        { ...b1, id: dupB, name: 'Twin' },
      ],
    });
    renderScreen(bridge);
    const runs = await screen.findByRole('table', { name: 'Runs on Fri 11 Dec' });
    const filter = screen.getByRole('group', { name: 'Narrow the runs by bot' });
    const total = within(runs).getAllByRole('row').length;
    const first = within(filter).getByRole('button', { name: 'Twin 1' });
    const second = within(filter).getByRole('button', { name: 'Twin 2' });
    await user.click(second);
    expect(within(runs).getAllByRole('row').length).toBeLessThan(total);
    await user.click(first);
    expect(within(runs).getAllByRole('row').length).toBeLessThan(total);
    await user.click(within(filter).getByRole('button', { name: 'All' }));
    expect(within(runs).getAllByRole('row').length).toBe(total);
  });

  it('a run opens a detail row with its reconciliation explained', async () => {
    const user = userEvent.setup();
    renderScreen(sampleBridge());
    const runs = await screen.findByRole('table', { name: 'Runs on Fri 11 Dec' });
    // The toggle names its visible time and thread; aria-controls exists only while open.
    const toggle = within(runs).getAllByRole('button', { name: /Run at .+ in .+: show detail/ })[0] as HTMLElement;
    expect(toggle).not.toHaveAttribute('aria-controls');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const detail = runs.querySelector(`#${toggle.getAttribute('aria-controls')}`);
    expect(detail).not.toBeNull();
    // The explanation names the run's own conversation and its check.
    expect(detail).toHaveTextContent('Fix CI on Windows runner');
    expect(detail?.querySelectorAll('.usage-run-detail-list > div').length).toBeGreaterThanOrEqual(4);
  });
});
