import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BRIDGE_CHANNELS, type MajarraBridge } from '../src/bridge';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import { ThreadList } from '../src/ThreadList';
import en from '../src/i18n/en.json';

const renderList = (bridge: MajarraBridge | null) =>
  render(
    <ThreadList bridge={bridge} />,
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
    expect(screen.getByRole('region', { name: en.threadsNav })).toBeInTheDocument();
    await screen.findByText(en.threadsEmpty);
  });

  it('shows a busy loading state while thread.list is pending', async () => {
    const { bridge, resolve } = deferredBridge();
    renderList(bridge);
    const region = screen.getByRole('region', { name: en.threadsNav });
    expect(region).toHaveAttribute('aria-busy', 'true');
    expect(within(region).getByRole('status')).toHaveTextContent(en.threadsLoading);
    resolve({ ok: true, data: [] });
    await screen.findByText(en.threadsEmpty);
    expect(region).toHaveAttribute('aria-busy', 'false');
  });

  it('lists threads newest first, each with its update time', async () => {
    renderList(createMockBridge({ threads: SAMPLE_THREADS }));
    const list = await screen.findByRole('list', { name: en.threadsNav });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(SAMPLE_THREADS.length);
    const [newest] = [...SAMPLE_THREADS].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const [first] = items;
    expect(first).toHaveTextContent(newest?.title ?? 'missing');
    expect(first?.querySelector('time')).toHaveAttribute('datetime', newest?.updatedAt ?? 'missing');
  });

  it('lets each title pick its own direction inside <bdi>, while the row sets none', async () => {
    renderList(createMockBridge({ threads: SAMPLE_THREADS }));
    const list = await screen.findByRole('list', { name: en.threadsNav });
    for (const title of within(list).getAllByTestId('thread-title')) {
      // <bdi> isolates the title's own direction; the row keeps the app's.
      expect(title).not.toHaveAttribute('dir');
      expect(title.querySelector('bdi')).toHaveTextContent(title.textContent ?? '');
    }
  });

  it('shows the empty state when there are no threads', async () => {
    renderList(createMockBridge({ threads: [] }));
    expect(await screen.findByText(en.threadsEmpty)).toBeInTheDocument();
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
    expect(alert).toHaveTextContent(en.threadsError);
    await user.click(within(alert).getByRole('button', { name: en.retry }));
    expect(await screen.findByRole('list', { name: en.threadsNav })).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('explains when the app bridge is missing, with no retry', () => {
    renderList(null);
    const note = screen.getByText(en.threadsUnavailable);
    expect(note).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.retry })).not.toBeInTheDocument();
  });
});

describe('ThreadList review fixes', () => {
  it('does not offer a retry that can never work when main has no thread.list yet', async () => {
    const invoke = vi
      .fn<MajarraBridge['invoke']>()
      .mockResolvedValue({ ok: false, error: { code: 'NOT_IMPLEMENTED', message: 'x' } });
    renderList({ channels: BRIDGE_CHANNELS, invoke });
    expect(await screen.findByText(en.threadsNotReady)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.retry })).not.toBeInTheDocument();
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

  it('folds the role chats under their chat, each by its part alone, and opens one', async () => {
    const onSelect = vi.fn();
    const onLoaded = vi.fn();
    render(
      <ThreadList bridge={answering(threads)} onSelect={onSelect} onLoaded={onLoaded} />,
    );
    const fold = await screen.findByRole('button', { name: '2 role chats' });
    expect(fold).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Research')).toBeNull();
    await userEvent.click(fold);
    const helpers = screen.getByRole('list', { name: en.threadRolesOf });
    const rows = within(helpers).getAllByRole('button');
    expect(rows.map((r) => r.querySelector('bdi')?.textContent)).toEqual(['Research', 'Copy']);
    expect(rows[0]).toHaveAttribute('title', 'Research (for Launch plan)');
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

  it('is open while one of them is on show', async () => {
    render(<ThreadList bridge={answering(threads)} onSelect={vi.fn()} selectedId="h2" />);
    expect(await screen.findByRole('button', { name: /^Copy/ })).toHaveAttribute('aria-current', 'true');
  });

  it('refuses a thread list whose parent is not text', async () => {
    renderList(answering([{ id: 'x', title: 't', createdAt: at(0), updatedAt: at(0), parentThreadId: 7 }]));
    expect(await screen.findByText(en.threadsError)).toBeInTheDocument();
  });
});
