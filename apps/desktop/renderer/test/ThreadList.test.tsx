import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '../src/i18n';
import { BRIDGE_CHANNELS, type MajarraBridge } from '../src/bridge';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import { ThreadList } from '../src/ThreadList';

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
    await screen.findByText('ما فيه محادثات بعد. أول رسالة تكتبها تبدأ وحدة.');
  });

  it('shows a busy loading state while thread.list is pending', async () => {
    const { bridge, resolve } = deferredBridge();
    renderList(bridge);
    const region = screen.getByRole('region', { name: 'المحادثات' });
    expect(region).toHaveAttribute('aria-busy', 'true');
    expect(within(region).getByRole('status')).toHaveTextContent('نجيب المحادثات');
    resolve({ ok: true, data: [] });
    await screen.findByText('ما فيه محادثات بعد. أول رسالة تكتبها تبدأ وحدة.');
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
    expect(await screen.findByText('ما فيه محادثات بعد. أول رسالة تكتبها تبدأ وحدة.')).toBeInTheDocument();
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
    expect(alert).toHaveTextContent('ما قدرت أجيب محادثاتك.');
    await user.click(within(alert).getByRole('button', { name: 'حاول مرة ثانية' }));
    expect(await screen.findByRole('list', { name: 'المحادثات' })).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('explains when the app bridge is missing, with no retry', () => {
    renderList(null);
    const note = screen.getByText('المحادثات تظهر داخل التطبيق فقط.');
    expect(note).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'حاول مرة ثانية' })).not.toBeInTheDocument();
  });
});

describe('ThreadList review fixes', () => {
  it('does not offer a retry that can never work when main has no thread.list yet', async () => {
    const invoke = vi
      .fn<MajarraBridge['invoke']>()
      .mockResolvedValue({ ok: false, error: { code: 'NOT_IMPLEMENTED', message: 'x' } });
    renderList({ channels: BRIDGE_CHANNELS, invoke });
    expect(await screen.findByText('المحادثات تشتغل في التحديث الجاي.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'حاول مرة ثانية' })).not.toBeInTheDocument();
  });

});
