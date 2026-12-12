import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import { I18nProvider, type Locale } from '../src/i18n';
import { MeetingsScreen } from '../src/meetings/MeetingsScreen';
import { getMeetingSeries, listMeetingSeries } from '../src/meetings/api';
import { createMockBridge, type MockMeeting } from '../src/mockBridge';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';

// P12-J3/J4: the person reads and forgets what the bots recorded from meeting notes.

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const FIRST: MockMeeting = {
  id: id(1),
  series: 'Weekly marketing',
  title: 'Weekly sync',
  heldOn: '2026-12-01',
  summary: 'Planned the launch.\nAgreed on the budget.',
  decisions: [],
  actions: [{ id: id(11), text: 'Draft the plan', owner: 'Ahmed', due: '2026-12-05', setOn: '2026-12-01' }],
};
const SECOND: MockMeeting = {
  id: id(2),
  series: 'Weekly marketing',
  title: 'Launch review',
  heldOn: '2026-12-08',
  summary: 'Moved the launch.',
  decisions: [{ id: id(21), text: 'Launch on Jan 24', decidedOn: '2026-12-08', replaced: 'Launch on Jan 10' }],
  actions: [],
};
const BOARD: MockMeeting = { id: id(3), series: 'Board', title: 'Q4 board', heldOn: '2026-11-20', summary: 'Approved hiring.', decisions: [], actions: [] };

function setup(meetings: MockMeeting[] = [FIRST, SECOND, BOARD], locale: Locale = 'en') {
  const mock = createMockBridge({ meetings });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  const onClose = vi.fn();
  render(
    <I18nProvider locale={locale}>
      <MeetingsScreen bridge={bridge} onClose={onClose} />
    </I18nProvider>,
  );
  return { mock, invoke, onClose, user: userEvent.setup() };
}

describe('P12-J3/J4 meetings api', () => {
  it('reads series and one series, and refuses a malformed answer', async () => {
    const mock = createMockBridge({ meetings: [FIRST, SECOND] });
    expect(await listMeetingSeries(mock)).toEqual({ ok: true, series: [{ series: 'Weekly marketing', meetings: 2, lastHeld: '2026-12-08' }] });
    const got = await getMeetingSeries(mock, 'weekly marketing');
    expect(got.ok && got.view.decisions.map((d) => d.text)).toEqual(['Launch on Jan 24']);
    const broken: MajarraBridge = {
      channels: mock.channels,
      invoke: (() => Promise.resolve({ ok: true, data: { series: [{ series: 'X', meetings: -1, lastHeld: 'soon' }] } })) as MajarraBridge['invoke'],
    };
    expect(await listMeetingSeries(broken)).toEqual({ ok: false, code: 'BAD_RESPONSE' });
  });
});

describe('P12-J3/J4 meetings screen', () => {
  it('lists series, opens one with its decisions and open actions, and reads a summary', async () => {
    const { user } = setup();
    expect(await screen.findByText('Weekly marketing')).toBeTruthy();
    expect(screen.getByText('2 meetings · last 2026-12-08')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Open Weekly marketing' }));
    expect(await screen.findByRole('heading', { name: 'Weekly marketing' })).toBeTruthy();
    expect(screen.getByText('Launch on Jan 24')).toBeTruthy();
    expect(screen.getByText('Decided 2026-12-08 · replaced: Launch on Jan 10')).toBeTruthy();
    expect(screen.getByText('Owner: Ahmed · Due 2026-12-05 · Set 2026-12-01')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Read Weekly sync' }));
    expect(await screen.findByRole('heading', { name: 'Weekly sync' })).toBeTruthy();
    expect(screen.getByText(/Planned the launch\./)).toBeTruthy();
  });

  it('forgets a meeting only on the second press, then a whole series', async () => {
    const { user, mock } = setup();
    await user.click(await screen.findByRole('button', { name: 'Open Weekly marketing' }));
    await user.click(await screen.findByRole('button', { name: 'Read Launch review' }));
    await user.click(await screen.findByRole('button', { name: 'Forget this meeting' }));
    expect(mock.meetingsKept()).toHaveLength(3);
    await user.click(screen.getByRole('button', { name: 'Press again to forget this meeting' }));
    expect(await screen.findByText('Forgot Launch review.')).toBeTruthy();
    expect(mock.meetingsKept().map((m) => m.id)).toEqual([id(1), id(3)]);
    await user.click(screen.getByRole('button', { name: 'Forget this series' }));
    await user.click(screen.getByRole('button', { name: 'Press again to forget every meeting in this series' }));
    expect(await screen.findByText('Forgot Weekly marketing.')).toBeTruthy();
    expect(mock.meetingsKept().map((m) => m.series)).toEqual(['Board']);
  });

  it('Escape goes back a level, then closes', async () => {
    const { user, onClose } = setup();
    await user.click(await screen.findByRole('button', { name: 'Open Board' }));
    await screen.findByRole('heading', { name: 'Board' });
    await user.keyboard('{Escape}');
    expect(await screen.findByRole('heading', { name: 'Meetings' })).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });

  it('says so when nothing is recorded, in Arabic too', async () => {
    setup([], 'ar');
    expect(await screen.findByText(ar.meetNone)).toBeTruthy();
    expect(Object.keys(en).filter((k) => k.startsWith('meet')).every((k) => k in ar)).toBe(true);
  });
});
