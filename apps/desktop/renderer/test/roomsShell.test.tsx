import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { I18nProvider, type Locale } from '../src/i18n';
import { createMockBridge, SAMPLE_ROOMS, SAMPLE_THREADS, type MockBridgeOptions } from '../src/mockBridge';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';

/** P2-F2: rooms wired into the shell: rail constellations, the editor, new chat in a room, the palette. */

async function renderShell(opts: { locale?: Locale; mock?: MockBridgeOptions } = {}) {
  const mock = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual', ...opts.mock });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { ...mock, channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  const user = userEvent.setup();
  render(
    <I18nProvider locale={opts.locale ?? 'en'}>
      <App bridge={bridge} />
    </I18nProvider>,
  );
  const rail = screen.getByRole('navigation', { name: opts.locale === 'ar' ? 'المجرة' : 'Galaxy' });
  const calls = (channel: BridgeChannel) => invoke.mock.calls.filter(([c]) => c === channel).map(([, p]) => p);
  return { user, rail, calls };
}

const roomsRegion = (rail: HTMLElement) => within(rail).findByRole('region', { name: /^(Rooms|الغرف)$/ });
const STARTER = SAMPLE_ROOMS[0] as (typeof SAMPLE_ROOMS)[number];

describe('rooms in the rail', () => {
  it('lists room.list rooms as constellations that open their editor', async () => {
    const { rail, user } = await renderShell();
    const region = await roomsRegion(rail);
    const row = await within(region).findByRole('button', { name: `${STARTER.name}, room: edit` });
    expect(row.querySelector('.constellation')).not.toBeNull();
    await user.click(row);
    expect(screen.getByRole('dialog', { name: `Edit ${STARTER.name}` })).toBeInTheDocument();
    expect(row).toHaveAttribute('aria-expanded', 'true');
  });

  it('New room creates one; the rail re-reads and says so', async () => {
    const { rail, user, calls } = await renderShell({ locale: 'ar' });
    const region = await roomsRegion(rail);
    await user.click(await within(region).findByRole('button', { name: 'غرفة جديدة' }));
    const dialog = screen.getByRole('dialog', { name: 'ارسم كوكبة جديدة' });
    await user.keyboard('الفريق الصغير');
    await user.click(await within(dialog).findByRole('checkbox', { name: 'General' }));
    await user.click(within(dialog).getByRole('button', { name: 'أنشئ الغرفة' }));
    expect(await within(region).findByRole('button', { name: 'الفريق الصغير، غرفة: تعديل' })).toBeInTheDocument();
    expect(within(region).getByRole('status')).toHaveTextContent('أضفنا «الفريق الصغير» كوكبةً جديدة في سمائك.');
    expect(calls('room.list').length).toBeGreaterThanOrEqual(2);
  });

  it('New chat in a room creates the thread with the roomId on first send', async () => {
    const { rail, user, calls } = await renderShell();
    const region = await roomsRegion(rail);
    await user.click(await within(region).findByRole('button', { name: `New chat in ${STARTER.name}` }));
    const main = screen.getByRole('main');
    expect(within(main).getByRole('heading', { level: 2 })).toHaveTextContent(`New chat in ${STARTER.name}`);
    const box = within(main).getByRole('combobox', { name: 'Your message' });
    await waitFor(() => expect(box).toHaveFocus());
    await user.keyboard('Plan the launch{Enter}');
    await waitFor(() => expect(calls('thread.create')).toEqual([{ title: 'Plan the launch', roomId: STARTER.id }]));
  });

  it('the palette has New room, Edit <room> and New chat in <room>, findable in both languages', async () => {
    const { rail, user } = await renderShell();
    await within(await roomsRegion(rail)).findByRole('button', { name: `${STARTER.name}, room: edit` });
    fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', ctrlKey: true });
    const input = within(screen.getByRole('dialog')).getByRole('combobox');
    await user.type(input, 'غرفة جديدة');
    expect(within(screen.getByRole('listbox')).getAllByRole('option')[0]).toHaveTextContent('New room');
    await user.clear(input);
    await user.type(input, STARTER.name);
    const rooms = within(screen.getByRole('group', { name: 'Rooms' })).getAllByRole('option');
    expect(rooms.map((o) => o.textContent)).toEqual([`Edit ${STARTER.name}`, `New chat in ${STARTER.name}`]);
  });
});
