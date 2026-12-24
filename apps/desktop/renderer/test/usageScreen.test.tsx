import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import type { MajarraBridge } from '../src/bridge';
import type { TodayUsage } from '../src/galaxy/model';
import { createMockBridge, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';
import { fetchRecentRuns, readUsageDay, readUsageRun, type UsageRun } from '../src/usage/api';
import type { UsagePlanView } from '../src/usage/plans';
import { sampleUsage } from '../src/usage/sampleUsage';
import { formatDayLong, runSpeed } from '../src/usage/format';
import { formatRate } from '../src/chat/speed';
import { UsageScreen } from '../src/usage/UsageScreen';
import en from '../src/i18n/en.json';

// P1-F3: the usage screen. A fixed "now" keeps the sample ledger the same on every run.
const NOW = new Date(2026, 11, 11, 18, 30);
const IDS = SAMPLE_THREADS.map((t) => t.id);
const TODAY: TodayUsage = { tokens: 82_778, costUsd: 0.092, capUsd: 2 };

function sampleBridge(extra: Parameters<typeof createMockBridge>[0] = {}): MockBridge {
  return createMockBridge({ threads: SAMPLE_THREADS, usage: sampleUsage(IDS, NOW), ...extra });
}

function renderScreen(bridge: MajarraBridge, onClose = vi.fn(), today: TodayUsage = TODAY) {
  const utils = render(
    <main>
        <UsageScreen bridge={bridge} today={today} onClose={onClose} />
      </main>,
  );
  return { ...utils, onClose };
}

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
      { id: 'b1', name: 'General' },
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
      ['r1', 'General', 0.02],
      ['r3', 'Researcher', run.costUsd],
    ]);
  });
});

describe('UsageScreen', () => {
  it("lists today's runs as a table, with who paid and the cross-check in words", async () => {
    renderScreen(sampleBridge());
    const runs = await screen.findByRole('table', { name: 'Runs on Fri 11 Dec' });
    const heads = within(runs).getAllByRole('columnheader').map((h) => h.textContent);
    expect(heads).toEqual(['Time', 'Chat', 'Model', 'Input', 'Output', 'Cache', 'Paid by']);
    const rows = within(runs).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    // Newest first; the thread title is the row header.
    const first = rows[0] as HTMLElement;
    expect(within(first).getByRole('rowheader')).toHaveTextContent('Fix CI on Windows runner');
    expect(within(first).getByText('Match')).toHaveAttribute('title', en.usageCheckMatchHint);
    // A plan's run says so; only an API key's run has a price.
    const paid = [...runs.querySelectorAll<HTMLElement>('.usage-paid')];
    expect(paid.map((c) => c.dataset['payer'])).toContain('plan');
    for (const cell of paid) {
      if (cell.dataset['payer'] === 'key') expect(cell).toHaveTextContent('$');
      else expect(cell).toHaveTextContent(en.usagePaidPlan);
    }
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

  it('explains all four checks behind a fold', async () => {
    const user = userEvent.setup();
    renderScreen(sampleBridge());
    const summary = await screen.findByText(en.usageLegendTitle);
    const fold = summary.closest('details') as HTMLDetailsElement;
    expect(fold.open).toBe(false);
    await user.click(summary);
    expect(fold.open).toBe(true);
    for (const word of ['Match', 'Mismatch', 'Result only', 'OTel only']) {
      expect(within(fold).getByText(word)).toBeInTheDocument();
    }
  });

  it('keeps the plans and the savings, and says so in a sentence, when nothing ran yet', async () => {
    renderScreen(createMockBridge({ threads: SAMPLE_THREADS }));
    expect(await screen.findByRole('heading', { name: en.usageEmptyTitle })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: en.usagePlansTitle })).toBeInTheDocument();
    expect(await screen.findByRole('switch', { name: en.usageSavingsToolOutput })).toBeInTheDocument();
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.queryByRole('figure')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('says what it is doing while the plans load', () => {
    const bridge = { channels: [], invoke: () => new Promise(() => undefined) } as unknown as MajarraBridge;
    renderScreen(bridge);
    expect(screen.getByText(en.usageLeadLoading)).toBeInTheDocument();
  });

  it('says a day had no runs when one is picked that had none', async () => {
    const user = userEvent.setup();
    renderScreen(sampleBridge());
    const figure = await screen.findByRole('figure', { name: 'Tokens per day, last 30 days' });
    const quiet = sampleUsage(IDS, NOW).series?.(30).filter((d) => d.runs === 0 && d.failedRuns === 0).at(-1);
    if (!quiet) throw new Error('no quiet day in the sample');
    await user.click(figure.querySelector(`[data-day="${quiet.day}"]`) as HTMLElement);
    const day = formatDayLong(quiet.day);
    const part = screen.getByRole('region', { name: `Runs on ${day}` });
    expect(within(part).getByText(en.usageRunsNone.replace('{day}', day))).toBeInTheDocument();
    expect(within(part).queryByRole('table')).toBeNull();
  });

  it('puts money after the plans, and before what the bots did', async () => {
    renderScreen(sampleBridge());
    const money = await screen.findByRole('heading', { name: en.usageMoneyTitle });
    const plans = screen.getByRole('group', { name: en.usagePlansTitle });
    const parts = screen.getByRole('tablist');
    expect(plans.compareDocumentPosition(money) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(money.compareDocumentPosition(parts) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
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
    await screen.findByRole('table', { name: 'Runs on Fri 11 Dec' });
    const count = () => calls.filter((c) => c === 'usage.series').length;
    const before = count();
    act(() => inner.emitUsageUpdated({ tokens: 1, costUsd: 0.1, backgroundCostUsd: 0, capUsd: 2 }));
    await waitFor(() => expect(count()).toBe(before * 2));
    // What was on screen stays while the new answer comes in.
    expect(screen.getByRole('table', { name: 'Runs on Fri 11 Dec' })).toBeInTheDocument();
  });

  it('starts at its title and goes back on Esc or the back button', async () => {
    const user = userEvent.setup();
    const { onClose } = renderScreen(sampleBridge());
    expect(screen.getByRole('heading', { name: 'Usage', level: 2 })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: en.usageBack }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  // The screenshots cover the pixels. Run times in <time datetime> and React's generated ids
  // depend on the machine, so they are left out.
  it('matches the snapshot', async () => {
    // P3-B12: plans whose lines do not depend on the clock: one out of room, one quiet.
    const at = NOW.getTime();
    const plans = (): UsagePlanView[] => [
      { engine: 'codex', usedPercent: 100, windowMins: 300, resetsAt: at + 3_600_000, reportedAt: at, limitedAt: at, limitedUntil: at + 3_600_000, full: true },
      { engine: 'claude', usedPercent: null, windowMins: null, resetsAt: null, reportedAt: null, limitedAt: null, limitedUntil: null, full: false },
    ];
    const { container } = renderScreen(sampleBridge({ usage: { ...sampleUsage(IDS, NOW), plans } }));
    await screen.findByRole('table', { name: 'Runs on Fri 11 Dec' });
    // The other parts load on their own, in groups not shown at first: found with hidden on.
    await screen.findByRole('heading', { name: 'Tokens by bot, last 30 days', hidden: true });
    await waitFor(() => expect(container.querySelector('.usage-table--bots')).not.toBeNull());
    await screen.findByRole('figure', { name: 'API key spending, last 14 days' });
    // Plan value: wait for its figures to finish rolling up.
    await screen.findByText("At API prices this month's usage would cost ≈$581.60.", undefined, { timeout: 3000 });
    await screen.findByText('At API prices this month\'s usage would cost ≈$32.50.', undefined, { timeout: 3000 });
    for (const el of container.querySelectorAll('[datetime]')) el.removeAttribute('datetime');
    for (const attr of ['id', 'aria-labelledby', 'aria-describedby', 'aria-controls']) {
      for (const el of container.querySelectorAll(`[${attr}]`)) el.setAttribute(attr, 'x');
    }
    expect(container.firstChild).toMatchSnapshot();
  });
});

describe('opening the usage screen', () => {
  it('opens from the header Today tile and goes back to the chat', async () => {
    const user = userEvent.setup();
    render(<App bridge={sampleBridge()} />);
    const open = await screen.findByRole('button', { name: 'Open usage' });
    expect(open.closest('[role="group"]')).toHaveAccessibleName('Today');
    await user.click(open);
    expect(await screen.findByRole('heading', { name: 'Usage', level: 2 })).toHaveFocus();
    expect(open).toHaveAttribute('aria-current', 'page');
    expect(document.querySelector('.shell')).toHaveAttribute('data-view', 'usage');
    // Esc here leaves the screen; it never cancels a run.
    expect(screen.getByRole('main')).not.toHaveAttribute('data-keymap-scope');
    await user.click(screen.getByRole('button', { name: en.usageBack }));
    expect(screen.queryByRole('heading', { name: 'Usage', level: 2 })).toBeNull();
    expect(screen.getByRole('main')).toHaveAttribute('data-keymap-scope', 'thread');
    expect(open).not.toHaveAttribute('aria-current');
  });

  it('opens from the command palette', async () => {
    const user = userEvent.setup();
    render(<App bridge={sampleBridge()} />);
    await screen.findByRole('button', { name: 'Open usage' });
    fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', ctrlKey: true });
    const combo = within(screen.getByRole('dialog')).getByRole('combobox');
    await user.type(combo, 'Usage');
    expect(within(screen.getByRole('listbox')).getAllByRole('option')).toHaveLength(1);
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('heading', { name: 'Usage', level: 2 })).toBeInTheDocument();
  });

  it("a job notice for the chat it covers uncovers that chat and keeps its draft (P11-B2)", async () => {
    const user = userEvent.setup();
    const bridge = sampleBridge({ reply: 'manual' });
    render(<App bridge={bridge} />);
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
    render(<App bridge={null} />);
    expect(screen.getByRole('group', { name: 'Today' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open usage' })).toBeNull();
  });
});
