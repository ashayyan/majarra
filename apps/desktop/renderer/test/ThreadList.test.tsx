import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '../src/i18n';
import { BRIDGE_CHANNELS, type MajarraBridge } from '../src/bridge';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import { ThreadList } from '../src/ThreadList';
import ar from '../src/i18n/ar.json';

const renderList = (bridge: MajarraBridge | null) =>
  render(
    <I18nProvider locale="ar">
      <ThreadList bridge={bridge} />
    </I18nProvider>,
  );

function deferredBridge() {
  let resolve: (v: unknown) => void = () => {};
  const bridge: MajarraBridge = {
    channels: BRIDGE_CHANNELS,
    invoke: vi.fn(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    ),
  };
  return { bridge, resolve: (v: unknown) => resolve(v) };
}

describe('ThreadList', () => {
  it('is a labelled region', async () => {
    renderList(createMockBridge());
    expect(screen.getByRole('region', { name: 'المحادثات' })).toBeInTheDocument();
    await screen.findByText(ar.threadsEmpty);
  });

  it('shows a busy loading state while thread.list is pending', async () => {
    const { bridge, resolve } = deferredBridge();
    renderList(bridge);
    const region = screen.getByRole('region', { name: 'المحادثات' });
    expect(region).toHaveAttribute('aria-busy', 'true');
    expect(within(region).getByRole('status')).toHaveTextContent(ar.threadsLoading);
    resolve({ ok: true, data: [] });
    await screen.findByText(ar.threadsEmpty);
    expect(region).toHaveAttribute('aria-busy', 'false');
  });

  it('lists threads newest first, each with its update time', async () => {
    renderList(createMockBridge({ threads: SAMPLE_THREADS }));
    const list = await screen.findByRole('list', { name: 'المحادثات' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(SAMPLE_THREADS.length);
    const [newest] = [...SAMPLE_THREADS].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const [first] = items;
    expect(first).toHaveTextContent(newest?.title ?? 'missing');
    expect(first?.querySelector('time')).toHaveAttribute('datetime', newest?.updatedAt ?? 'missing');
  });

  it('lets each title pick its own direction inside <bdi>, while the row keeps the Arabic start edge', async () => {
    renderList(createMockBridge({ threads: SAMPLE_THREADS }));
    const list = await screen.findByRole('list', { name: 'المحادثات' });
    for (const title of within(list).getAllByTestId('thread-title')) {
      // No dir on the row: it inherits rtl, so English titles align right like the Arabic ones
      // (QA screenshot review on #9). <bdi> still isolates the title's own direction.
      expect(title).not.toHaveAttribute('dir');
      expect(title.querySelector('bdi')).toHaveTextContent(title.textContent ?? '');
    }
  });

  it('shows the empty state when there are no threads', async () => {
    renderList(createMockBridge({ threads: [] }));
    expect(await screen.findByText(ar.threadsEmpty)).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('shows an error with a retry that reloads the list', async () => {
    const user = userEvent.setup();
    const invoke = vi
      .fn<MajarraBridge['invoke']>()
      .mockResolvedValueOnce({ ok: false, error: { code: 'INTERNAL', message: 'Request failed' } })
      .mockResolvedValueOnce({ ok: true, data: SAMPLE_THREADS });
    renderList({ channels: BRIDGE_CHANNELS, invoke });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(ar.threadsError);
    await user.click(within(alert).getByRole('button', { name: ar.retry }));
    expect(await screen.findByRole('list', { name: 'المحادثات' })).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('explains when the app bridge is missing, with no retry', () => {
    renderList(null);
    const note = screen.getByText(ar.threadsUnavailable);
    expect(note).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: ar.retry })).not.toBeInTheDocument();
  });
});

describe('ThreadList review fixes', () => {
  it('does not offer a retry that can never work when main has no thread.list yet', async () => {
    const invoke = vi
      .fn<MajarraBridge['invoke']>()
      .mockResolvedValue({ ok: false, error: { code: 'NOT_IMPLEMENTED', message: 'x' } });
    renderList({ channels: BRIDGE_CHANNELS, invoke });
    expect(await screen.findByText(ar.threadsNotReady)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: ar.retry })).not.toBeInTheDocument();
  });

});

describe('helpers under the chat that asked (P8-B5)', () => {
  const at = (m: number) => `2026-12-11T10:${String(m).padStart(2, '0')}:00.000Z`;
  const threads = [
    { id: 'top', title: 'Launch plan', createdAt: at(0), updatedAt: at(1) },
    { id: 'h1', title: 'Research (for Launch plan)', createdAt: at(2), updatedAt: at(5), parentThreadId: 'top' },
    { id: 'h2', title: 'Copy (for Launch plan)', createdAt: at(2), updatedAt: at(4), parentThreadId: 'top' },
    { id: 'other', title: 'Other chat', createdAt: at(0), updatedAt: at(3) },
    { id: 'orphan', title: 'Lost helper', createdAt: at(0), updatedAt: at(2), parentThreadId: 'gone' },
  ];
  const answering = (data: unknown): MajarraBridge => ({ channels: BRIDGE_CHANNELS, invoke: vi.fn(() => Promise.resolve({ ok: true, data })) });

  it('groups helpers under their chat and keeps a lost helper on its own', async () => {
    const { groupThreads, railOrder } = await import('../src/ThreadList');
    const sorted = [...threads].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    expect(groupThreads(sorted).map((g) => [g.thread.id, g.helpers.map((h) => h.id)])).toEqual([
      ['other', []],
      ['orphan', []],
      ['top', ['h1', 'h2']],
    ]);
    expect(railOrder(sorted).map((t) => t.id)).toEqual(['other', 'orphan', 'top', 'h1', 'h2']);
  });

  it('shows the helpers as a labelled list under their chat, each marked as a helper, and opens one', async () => {
    const onSelect = vi.fn();
    const onLoaded = vi.fn();
    render(
      <I18nProvider locale="ar">
        <ThreadList bridge={answering(threads)} onSelect={onSelect} onLoaded={onLoaded} />
      </I18nProvider>,
    );
    const helpers = await screen.findByRole('list', { name: ar.threadHelpers });
    const rows = within(helpers).getAllByRole('button');
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining(`${ar.threadHelper}: Research (for Launch plan)`),
      expect.stringContaining(`${ar.threadHelper}: Copy (for Launch plan)`),
    ]);
    // The helpers' list sits inside the asking chat's row.
    expect(helpers.closest('li')).toHaveTextContent('Launch plan');
    await userEvent.click(rows[0] as HTMLElement);
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'h1' }));
    expect(onLoaded).toHaveBeenLastCalledWith([
      expect.objectContaining({ id: 'other' }),
      expect.objectContaining({ id: 'orphan' }),
      expect.objectContaining({ id: 'top' }),
      expect.objectContaining({ id: 'h1' }),
      expect.objectContaining({ id: 'h2' }),
    ]);
  });

  it('refuses a thread list whose parent is not text', async () => {
    renderList(answering([{ id: 'x', title: 't', createdAt: at(0), updatedAt: at(0), parentThreadId: 7 }]));
    expect(await screen.findByText(ar.threadsError)).toBeInTheDocument();
  });
});
