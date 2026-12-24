import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import { MeetingsScreen } from '../src/meetings/MeetingsScreen';
import { getMeetingSeries, listMeetingSeries } from '../src/meetings/api';
import { createMockBridge, type MockMeeting } from '../src/mockBridge';
import en from '../src/i18n/en.json';
import { fillTemplate } from '../src/galaxy/model';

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

function setup(meetings: MockMeeting[] = [FIRST, SECOND, BOARD]) {
  const mock = createMockBridge({ meetings });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  const onClose = vi.fn();
  render(
    <MeetingsScreen bridge={bridge} onClose={onClose} />,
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
    expect(screen.getByText(fillTemplate(en.meetSeriesLine, { n: '2' }))).toBeTruthy();
    expect(screen.getByText('Last on 8 Dec 2026')).toBeTruthy();
    expect(screen.getByText('1 meeting')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /^Weekly marketing/ }));
    expect(await screen.findByRole('heading', { name: 'Weekly marketing' })).toBeTruthy();
    expect(screen.getByText('Launch on Jan 24')).toBeTruthy();
    expect(screen.getByText('Decided 8 Dec 2026')).toBeTruthy();
    expect(screen.getByText('Replaced: Launch on Jan 10')).toBeTruthy();
    for (const words of ['Owner: Ahmed', 'Due 5 Dec 2026', 'Set 1 Dec 2026']) expect(screen.getByText(words)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /^Weekly sync/ }));
    expect(await screen.findByRole('heading', { name: 'Weekly sync' })).toBeTruthy();
    expect(screen.getByText(/Planned the launch\./)).toBeTruthy();
    expect(screen.getByText('Weekly marketing, 1 Dec 2026')).toBeTruthy();
    // Back goes up one level at a time, and says where to.
    await user.click(screen.getByRole('button', { name: 'Weekly marketing' }));
    await user.click(await screen.findByRole('button', { name: en.meetBackToList }));
    expect(await screen.findByRole('heading', { name: en.meetTitle })).toHaveFocus();
  });

  it('forgets a meeting only on the second press, then a whole series', async () => {
    const { user, mock } = setup();
    await user.click(await screen.findByRole('button', { name: /^Weekly marketing/ }));
    await user.click(await screen.findByRole('button', { name: /^Launch review/ }));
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
    await user.click(await screen.findByRole('button', { name: /^Board/ }));
    await screen.findByRole('heading', { name: 'Board' });
    await user.keyboard('{Escape}');
    expect(await screen.findByRole('heading', { name: 'Meetings' })).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });

  it('says it is reading, and a failure can be tried again and never reads as empty', async () => {
    const mock = createMockBridge({ meetings: [BOARD] });
    let fail = true;
    const bridge: MajarraBridge = {
      channels: mock.channels,
      invoke: ((channel: BridgeChannel, payload: never) => (fail ? Promise.reject(new Error('no')) : mock.invoke(channel, payload))) as MajarraBridge['invoke'],
    };
    render(<MeetingsScreen bridge={bridge} onClose={vi.fn()} />);
    expect(screen.getByText(en.meetLoading)).toBeTruthy();
    expect(await screen.findByText(en.meetLoadFailed)).toBeTruthy();
    expect(screen.queryByText(en.meetNone)).toBeNull();
    fail = false;
    await userEvent.setup().click(screen.getByRole('button', { name: en.docTryAgain }));
    expect(await screen.findByRole('button', { name: /^Board/ })).toBeTruthy();
  });

  it('says so when nothing is recorded', async () => {
    setup([]);
    expect(await screen.findByText(en.meetNone)).toBeTruthy();
  });
});
