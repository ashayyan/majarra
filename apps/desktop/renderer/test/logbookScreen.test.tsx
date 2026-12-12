import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { App } from '../src/App';
import type { AuditEntry, MajarraBridge } from '../src/bridge';
import { I18nProvider, type Locale } from '../src/i18n';
import { LogbookScreen } from '../src/logbook/LogbookScreen';
import { LOG_PAGE } from '../src/logbook/model';
import { sampleAudit } from '../src/logbook/sampleLog';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';

// P4-F1: the logbook screen against the mock bridge, in both languages.
// The clock stands at noon today: before 08:50 the sample moves today's lines, and the
// expected times would then fail every night after midnight. Only Date is faked; timers run.
const real = new Date();
const NOW = new Date(real.getFullYear(), real.getMonth(), real.getDate(), 12, 0, 0);
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW, shouldAdvanceTime: true });
});
afterAll(() => {
  vi.useRealTimers();
});
const OPERATOR = SAMPLE_BOTS[2];
const RESEARCHER = SAMPLE_BOTS[1];

function logBridge(audit: readonly Omit<AuditEntry, 'id'>[] = sampleAudit(NOW)): MockBridge {
  return createMockBridge({ threads: SAMPLE_THREADS, audit, reply: 'manual' });
}

function renderScreen(bridge: MajarraBridge, locale: Locale = 'en', onClose = vi.fn()) {
  const utils = render(
    <I18nProvider locale={locale}>
      <main>
        <LogbookScreen bridge={bridge} bots={SAMPLE_BOTS} rooms={[]} threads={SAMPLE_THREADS} onClose={onClose} />
      </main>
    </I18nProvider>,
  );
  return { ...utils, onClose };
}

const entries = () => [...document.querySelectorAll<HTMLElement>('[data-entry]')];
const lines = () => entries().map((e) => e.querySelector('.logbook-line')?.textContent);
const listCalls = (bridge: MockBridge) => vi.mocked(bridge.invoke).mock.calls.filter(([c]) => c === 'audit.list').map(([, p]) => p);

function spy(mock: MockBridge): MockBridge {
  return { ...mock, invoke: vi.fn(mock.invoke) as MajarraBridge['invoke'] } as MockBridge;
}

describe('P4-F1 logbook screen', () => {
  for (const locale of ['en', 'ar'] as const) {
    it(`${locale}: groups entries by day, newest first, with time, kind words, planet and summary`, async () => {
      renderScreen(logBridge(), locale);
      await waitFor(() => expect(entries().length).toBeGreaterThan(0));
      const days = [...document.querySelectorAll('.logbook-day-title')].map((h) => h.textContent);
      expect(days.slice(0, 2)).toEqual(locale === 'en' ? ['Today', 'Yesterday'] : ['اليوم', 'أمس']);
      expect(days).toHaveLength(5);
      // Newest first: the key removed at 08:50 today leads.
      expect(lines()[0]).toBe(locale === 'en' ? 'Removed the key openai' : 'حذفت المفتاح openai');
      const approved = entries().find((e) => e.dataset.kind === 'approval_decision');
      expect(approved?.querySelector('.logbook-line')?.textContent).toBe(locale === 'en' ? 'You allowed Bash' : 'سمحت بـ Bash');
      expect(approved?.querySelector('time')).toHaveTextContent('08:42');
      expect(approved?.querySelector('.logbook-tag')).toHaveTextContent(locale === 'en' ? 'Approval' : 'موافقة');
      // The planet's name is isolated, in its colour.
      const who = approved?.querySelector('.logbook-who');
      expect(who?.querySelector('bdi')).toHaveTextContent(OPERATOR?.name ?? '');
      expect(who?.querySelector('.speaker-planet')).toHaveAttribute('data-planet', 'rose');
      // A tool's target is engine text: left to right, isolated, with the redaction marker as main wrote it.
      const push = entries().find((e) => e.textContent?.includes('git push'));
      expect(push?.querySelector('.logbook-detail bdi')).toHaveAttribute('dir', 'ltr');
      expect(push?.textContent).toContain('‹secret:github-token›');
      // A bot that is gone says so instead of an id.
      expect(screen.getAllByText(locale === 'en' ? 'A planet that left your sky' : 'كوكب غادر سماءك').length).toBeGreaterThan(0);
      expect(document.body.textContent).not.toMatch(/7b0c1d2e/);
    });
  }

  it('filters by kind and by planet through audit.list, and shows a filtered-empty line', async () => {
    const bridge = spy(logBridge());
    const user = userEvent.setup();
    renderScreen(bridge);
    await waitFor(() => expect(entries().length).toBe(18));
    await user.click(screen.getByRole('button', { name: 'Approvals' }));
    await waitFor(() => expect(entries().map((e) => e.dataset.kind)).toEqual(['approval_decision', 'approval_decision']));
    expect(screen.getByRole('button', { name: 'Approvals' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: new RegExp(RESEARCHER?.name ?? '') }));
    await waitFor(() => expect(screen.getByText('Nothing like that in the logbook yet. Try another filter.')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Everything' }));
    await waitFor(() => expect(entries().length).toBe(5));
    expect(listCalls(bridge)).toEqual([
      { limit: LOG_PAGE },
      { limit: LOG_PAGE, kinds: ['approval_decision'] },
      { limit: LOG_PAGE, kinds: ['approval_decision'], botId: RESEARCHER?.id },
      { limit: LOG_PAGE, botId: RESEARCHER?.id },
    ]);
  });

  it('pages older entries on request, then says it reached the start', async () => {
    const many = Array.from({ length: LOG_PAGE + 7 }, (_, i) => ({
      at: new Date(NOW.getTime() - (LOG_PAGE + 7 - i) * 60_000).toISOString(),
      kind: 'tool_call' as const,
      threadId: null,
      runId: null,
      botId: null,
      roomId: null,
      summary: `Read: file-${i + 1}.md`,
    }));
    const bridge = spy(logBridge(many));
    const user = userEvent.setup();
    renderScreen(bridge);
    await waitFor(() => expect(entries()).toHaveLength(LOG_PAGE));
    expect(screen.queryByText("That's the first page of the logbook.")).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show older entries' }));
    await waitFor(() => expect(entries()).toHaveLength(LOG_PAGE + 7));
    expect(entries().at(-1)?.textContent).toContain('file-1.md');
    expect(screen.getByText("That's the first page of the logbook.")).toBeInTheDocument();
    expect(listCalls(bridge).at(-1)).toEqual({ limit: LOG_PAGE, before: 8 });
  });

  for (const locale of ['en', 'ar'] as const) {
    it(`${locale}: new entries and run steps appear at the top while open; filtered-out ones do not`, async () => {
      const bridge = logBridge();
      renderScreen(bridge, locale);
      await waitFor(() => expect(entries().length).toBe(18));
      act(() => {
        bridge.appendAudit({ kind: 'secret_put', threadId: null, runId: null, botId: null, roomId: null, summary: 'anthropic' });
      });
      expect(lines()[0]).toBe(locale === 'en' ? 'Saved the key anthropic' : 'حفظت المفتاح anthropic');
      expect(entries()[0]).toHaveAttribute('data-fresh', 'true');
      expect(document.querySelector('[aria-live="polite"]')).toHaveTextContent(locale === 'en' ? '1 new in the logbook' : 'جديد في السجل: 1');
      // An off-shape push is dropped.
      act(() => bridge.emitAuditAppended({ id: 99, kind: 'made_up' }));
      expect(entries()).toHaveLength(19);

      // On the road: a run's tool step, then its approval, then gone with its result.
      const thread = SAMPLE_THREADS[0]?.id ?? '';
      act(() => bridge.emit({ threadId: thread, botId: OPERATOR?.id, event: { runId: 'r9', seq: 0, type: 'tool_call', toolCallId: 'a', name: 'Bash', input: { command: 'dir' } } }));
      const road = () => screen.queryByRole('region', { name: locale === 'en' ? 'On the road now' : 'على الدرب الآن' });
      expect(road()).toHaveTextContent(locale === 'en' ? 'Using Bash' : 'يستخدم Bash');
      expect(road()).toHaveTextContent('dir');
      expect(road()).toHaveTextContent(OPERATOR?.name ?? '');
      act(() =>
        bridge.emit({
          threadId: thread,
          botId: OPERATOR?.id,
          event: { runId: 'r9', seq: 1, type: 'approval_request', approvalId: 'p', toolCallId: 'b', tool: 'Bash', summary: 'del build', risk: 'high' },
        }),
      );
      expect(road()).toHaveTextContent(locale === 'en' ? 'Waiting for your approval: Bash' : 'ينتظر موافقتك: Bash');
      act(() => bridge.emit({ threadId: thread, event: { runId: 'r9', seq: 2, type: 'result', status: 'completed' } }));
      expect(road()).toBeNull();
    });
  }

  it('shows an approval that was already waiting when the screen opened, unless its run ended meanwhile', async () => {
    const mock = logBridge();
    const [first, second] = SAMPLE_THREADS;
    const pendingFor: Record<string, { runId: string }[]> = {
      [first?.id ?? '']: [{ runId: 'r-wait' }],
      [second?.id ?? '']: [{ runId: 'r-done' }],
    };
    let answer: () => void = () => undefined;
    const answered = new Promise<void>((r) => (answer = r));
    const bridge = {
      ...mock,
      invoke: (async (channel: string, payload: unknown) => {
        if (channel !== 'approval.listPending') return mock.invoke(channel as never, payload as never);
        await answered;
        const threadId = (payload as { threadId: string }).threadId;
        const approvals = (pendingFor[threadId] ?? []).map(({ runId }) => ({
          approvalId: `a-${runId}`,
          runId,
          toolCallId: 'c',
          tool: 'Bash',
          summary: 'del build',
          risk: 'high',
        }));
        return { ok: true, data: { approvals } };
      }) as MajarraBridge['invoke'],
    } as MockBridge;
    renderScreen(bridge);
    await waitFor(() => expect(entries().length).toBeGreaterThan(0));
    // r-done finishes before the answer comes back: it must not appear.
    act(() => mock.emit({ threadId: second?.id ?? '', event: { runId: 'r-done', seq: 5, type: 'result', status: 'completed' } }));
    await act(async () => {
      answer();
      await answered;
    });
    const road = () => screen.queryByRole('region', { name: 'On the road now' });
    await waitFor(() => expect(road()).toHaveTextContent('Waiting for your approval: Bash'));
    expect(road()?.querySelectorAll('li')).toHaveLength(1);
    // Its result still clears it.
    act(() => mock.emit({ threadId: first?.id ?? '', event: { runId: 'r-wait', seq: 9, type: 'result', status: 'completed' } }));
    expect(road()).toBeNull();
  });

  it('keeps a live entry out when the filter excludes it', async () => {
    const bridge = logBridge();
    const user = userEvent.setup();
    renderScreen(bridge);
    await waitFor(() => expect(entries().length).toBe(18));
    await user.click(screen.getByRole('button', { name: 'Keys' }));
    await waitFor(() => expect(entries()).toHaveLength(2));
    act(() => {
      bridge.appendAudit({ kind: 'tool_call', threadId: null, runId: null, botId: null, roomId: null, summary: 'Bash: ls' });
      bridge.appendAudit({ kind: 'secret_delete', threadId: null, runId: null, botId: null, roomId: null, summary: 'gh' });
    });
    expect(lines()).toEqual(['Removed the key gh', 'Removed the key openai', 'Saved the key openai']);
  });

  it('saves a copy of what is shown through main, says how many, and says the copy holds no secrets', async () => {
    const bridge = logBridge();
    const user = userEvent.setup();
    renderScreen(bridge);
    await waitFor(() => expect(entries().length).toBe(18));
    await user.click(screen.getByRole('button', { name: 'Tools' }));
    await waitFor(() => expect(entries()).toHaveLength(4));
    const save = screen.getByRole('button', { name: 'Save a copy' });
    expect(save).toHaveAccessibleDescription(/Secrets were masked when each entry was written, so the copy holds none/);
    await user.click(save);
    await waitFor(() => expect(screen.getByText('Copy saved: 4 entries.')).toBeInTheDocument());
    const ids = entries().map((e) => Number(e.dataset.entry));
    expect(bridge.exports).toEqual([{ from: Math.min(...ids), through: Math.max(...ids), kinds: ['tool_call'], count: 4 }]);
  });

  it('says so when the copy could not be saved, and nothing when the dialog was closed', async () => {
    const mock = logBridge();
    let answer: unknown = { ok: true, data: { saved: false, count: 0 } };
    const bridge = {
      ...mock,
      invoke: (async (channel: string, payload: unknown) =>
        channel === 'audit.export' ? answer : mock.invoke(channel as never, payload as never)) as MajarraBridge['invoke'],
    } as MockBridge;
    const user = userEvent.setup();
    renderScreen(bridge, 'ar');
    await waitFor(() => expect(entries().length).toBe(18));
    await user.click(screen.getByRole('button', { name: 'احفظ نسخة' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'احفظ نسخة' })).not.toHaveAttribute('aria-disabled', 'true'));
    expect(document.querySelector('.logbook-save-status')).toHaveTextContent('');
    answer = { ok: false, error: { code: 'INTERNAL', message: 'disk full at C:\\secret' } };
    await user.click(screen.getByRole('button', { name: 'احفظ نسخة' }));
    await waitFor(() => expect(screen.getByText('تعذّر حفظ النسخة. حاول مرة أخرى.')).toBeInTheDocument());
    expect(document.body.textContent).not.toContain('disk full');
  });

  it('is keyboard navigable: one tab stop into the list, arrows and Home/End move, Esc goes back', async () => {
    const bridge = logBridge();
    const user = userEvent.setup();
    const { onClose } = renderScreen(bridge);
    await waitFor(() => expect(entries().length).toBe(18));
    expect(screen.getByRole('heading', { level: 2, name: 'Logbook' })).toHaveFocus();
    const list = entries();
    expect(list.filter((e) => e.tabIndex === 0)).toEqual([list[0]]);
    list[0]?.focus();
    await user.keyboard('{ArrowDown}');
    expect(list[1]).toHaveFocus();
    await user.keyboard('{End}');
    expect(list.at(-1)).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(list.at(-1)).toHaveFocus();
    await user.keyboard('{Home}');
    expect(list[0]).toHaveFocus();
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(list[2]).toHaveAttribute('tabindex', '0');
    expect(list[0]).toHaveAttribute('tabindex', '-1');
    fireEvent.keyDown(list[2] as HTMLElement, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  for (const locale of ['en', 'ar'] as const) {
    it(`${locale}: an empty logbook shows Suhail over the dunes and one sentence; a failed read offers a retry`, async () => {
      const bridge = logBridge([]);
      const { unmount } = renderScreen(bridge, locale);
      expect(
        await screen.findByRole('heading', { level: 3, name: locale === 'en' ? 'The logbook is still blank' : 'السجل ما زال فارغًا' }),
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: locale === 'en' ? 'Save a copy' : 'احفظ نسخة' })).toBeNull();
      unmount();

      const failing = createMockBridge({ fail: { 'audit.list': 'INTERNAL' } });
      renderScreen(failing, locale);
      expect(await screen.findByRole('alert')).toHaveTextContent(locale === 'en' ? "I couldn't open the logbook" : 'تعذّر فتح السجل');
    });
  }

  it('shows the live marker, held still under reduced motion', async () => {
    const original = globalThis.matchMedia;
    globalThis.matchMedia = ((q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {} })) as never;
    try {
      renderScreen(logBridge());
      const live = await screen.findByText('Live');
      expect(live.closest('.logbook-live')).toHaveAttribute('data-motion', 'still');
      expect(live.closest('.logbook-live')?.querySelector('.logbook-live-lamp')).toHaveStyle({ animationName: 'none' });
    } finally {
      globalThis.matchMedia = original;
    }
  });
});

describe('P4-F1 logbook in the shell', () => {
  function Shell({ start = 'en' as Locale, bridge }: { start?: Locale; bridge: MockBridge }) {
    const [locale, setLocale] = useState<Locale>(start);
    return (
      <I18nProvider locale={locale} onLocaleChange={setLocale}>
        <App bridge={bridge} />
      </I18nProvider>
    );
  }

  for (const [locale, query] of [
    ['en', 'audit'],
    ['en', 'history'],
    ['ar', 'السجل'],
    ['ar', 'audit'],
  ] as const) {
    it(`${locale}: the palette finds the logbook by "${query}" and opens it; Esc goes back to the chat`, async () => {
      const bridge = logBridge();
      const user = userEvent.setup();
      render(<Shell start={locale} bridge={bridge} />);
      await within(screen.getByRole('navigation')).findByRole('button', { name: /^General/ });
      fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', ctrlKey: true });
      await user.type(within(screen.getByRole('dialog')).getByRole('combobox'), query);
      const first = within(screen.getByRole('listbox')).getAllByRole('option')[0];
      expect(first).toHaveTextContent(locale === 'en' ? 'Open the logbook' : 'افتح السجل');
      await user.keyboard('{Enter}');
      const title = await screen.findByRole('heading', { level: 2, name: locale === 'en' ? 'Logbook' : 'السجل' });
      await waitFor(() => expect(title).toHaveFocus());
      expect(document.querySelector('.shell')).toHaveAttribute('data-view', 'logbook');
      await waitFor(() => expect(entries().length).toBe(18));
      fireEvent.keyDown(entries()[0] as HTMLElement, { key: 'Escape' });
      await waitFor(() => expect(document.querySelector('.shell')).toHaveAttribute('data-view', 'chat'));
    });
  }
});
