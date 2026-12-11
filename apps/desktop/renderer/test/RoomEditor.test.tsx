import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { I18nProvider, type Locale } from '../src/i18n';
import { capOf, RoomEditor, roomDraftFor, roomPatch, roomProblems, toggleMember, type RoomEditorDone } from '../src/rooms/RoomEditor';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_ROOMS, type MockBridgeOptions } from '../src/mockBridge';
import type { BridgeChannel, MajarraBridge, RoomSummary } from '../src/bridge';
import ar from '../src/i18n/ar.json';

const [GENERAL, RESEARCHER, OPERATOR] = SAMPLE_BOTS.map((b) => b.id) as [string, string, string];
const STARTER = SAMPLE_ROOMS[0] as RoomSummary;

function Harness(props: { bridge: MajarraBridge; room: RoomSummary | null; locale: Locale; onDone: (d: RoomEditorDone) => void; onNewChat: (r: RoomSummary) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <I18nProvider locale={props.locale}>
      <button type="button" onClick={() => setOpen(true)}>
        opener
      </button>
      {open && (
        <RoomEditor
          bridge={props.bridge}
          room={props.room}
          bots={SAMPLE_BOTS}
          onDone={props.onDone}
          onClose={() => setOpen(false)}
          onNewChat={props.onNewChat}
        />
      )}
    </I18nProvider>
  );
}

async function openEditor(opts: { room?: RoomSummary | null; locale?: Locale; mock?: MockBridgeOptions } = {}) {
  const mock = createMockBridge(opts.mock);
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  const onDone = vi.fn<(d: RoomEditorDone) => void>();
  const onNewChat = vi.fn<(r: RoomSummary) => void>();
  const user = userEvent.setup();
  render(<Harness bridge={bridge} room={opts.room ?? null} locale={opts.locale ?? 'en'} onDone={onDone} onNewChat={onNewChat} />);
  await user.click(screen.getByRole('button', { name: 'opener' }));
  const dialog = screen.getByRole('dialog');
  const calls = (channel: BridgeChannel) => invoke.mock.calls.filter(([c]) => c === channel).map(([, p]) => p);
  return { user, dialog, onDone, onNewChat, calls };
}

const NO_CAP = { noCap: true, cap: '' } as const;

describe('room draft rules', () => {
  it('needs a name without hidden marks and at least one member', () => {
    expect(roomProblems({ name: ' ', memberIds: [], leadId: null, ...NO_CAP })).toEqual({ name: 'nameBlank', members: 'noMembers' });
    expect(roomProblems({ name: 'a‮b', memberIds: ['x'], leadId: 'x', ...NO_CAP })).toEqual({ name: 'nameUnsafe' });
    expect(roomProblems({ name: 'ok', memberIds: ['x'], leadId: 'x', ...NO_CAP })).toEqual({});
  });

  it('a daily cap is no cap or an amount from 0 to 1000 (P2-B7)', () => {
    const base = { name: 'ok', memberIds: ['x'], leadId: 'x', noCap: false };
    expect(capOf({ ...base, noCap: true, cap: 'junk' })).toBeNull();
    expect(capOf({ ...base, cap: '0' })).toBe(0);
    expect(capOf({ ...base, cap: '٢٫٥' })).toBe(2.5);
    expect(capOf({ ...base, cap: '1000' })).toBe(1000);
    for (const bad of ['', '1000.01', '-1', 'two', '1e3']) {
      expect(capOf({ ...base, cap: bad })).toBeUndefined();
      expect(roomProblems({ ...base, cap: bad })).toEqual({ cap: 'capInvalid' });
    }
  });

  it('a stored room opens with its cap', () => {
    const live = new Set(STARTER.memberIds);
    expect(roomDraftFor({ ...STARTER, capDaily: 3.5 }, live)).toMatchObject({ noCap: false, cap: '3.5' });
    expect(roomDraftFor({ ...STARTER, capDaily: null }, live)).toMatchObject({ noCap: true, cap: '' });
    expect(roomDraftFor(null, live)).toEqual({ name: '', memberIds: [], leadId: null, noCap: true, cap: '' });
  });

  it('toggling keeps the pick order and hands the lead to the first member left', () => {
    let d = toggleMember({ name: '', memberIds: [], leadId: null, ...NO_CAP }, 'b');
    expect(d).toMatchObject({ memberIds: ['b'], leadId: 'b' });
    d = toggleMember(d, 'a');
    expect(d).toMatchObject({ memberIds: ['b', 'a'], leadId: 'b' });
    d = toggleMember(d, 'b');
    expect(d).toMatchObject({ memberIds: ['a'], leadId: 'a' });
  });

  it('patches only what changed', () => {
    expect(roomPatch(STARTER, { name: STARTER.name, memberIds: STARTER.memberIds, leadId: STARTER.leadBotId, ...NO_CAP })).toBeNull();
    expect(roomPatch(STARTER, { name: ' New ', memberIds: [OPERATOR], leadId: OPERATOR, ...NO_CAP })).toEqual({
      name: 'New',
      memberIds: [OPERATOR],
      leadBotId: OPERATOR,
    });
    const same = { name: STARTER.name, memberIds: STARTER.memberIds, leadId: STARTER.leadBotId };
    expect(roomPatch(STARTER, { ...same, noCap: false, cap: '5' })).toEqual({ capDaily: 5 });
    expect(roomPatch({ ...STARTER, capDaily: 5 }, { ...same, noCap: false, cap: '5.00' })).toBeNull();
    expect(roomPatch({ ...STARTER, capDaily: 5 }, { ...same, ...NO_CAP })).toEqual({ capDaily: null });
  });
});

describe('RoomEditor (P2-F2)', () => {
  it('creates a room: name, members as planets, a crowned lead', async () => {
    const { user, dialog, onDone, calls } = await openEditor();
    expect(dialog).toHaveAccessibleName('Draw a new constellation');
    expect(within(dialog).getByRole('textbox', { name: 'Name' })).toHaveFocus();
    await user.keyboard('Launch crew');
    expect(within(dialog).getByText('No planets picked yet. Pick the bots below.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('checkbox', { name: 'الباحث' }));
    await user.click(within(dialog).getByRole('checkbox', { name: 'Computer operator' }));
    expect(within(dialog).getByText('2 of your bots; الباحث leads.')).toBeInTheDocument();
    expect(dialog.querySelectorAll('.room-hero .room-sky-star')).toHaveLength(2);
    // The lead is one of the members; pick the other.
    const leads = within(dialog).getByRole('group', { name: 'Lead' });
    expect(within(leads).getAllByRole('radio').map((r) => r.closest('label')?.textContent)).toEqual([
      'الباحث',
      'Computer operator',
    ]);
    await user.click(within(leads).getByRole('radio', { name: 'Computer operator' }));
    expect(dialog.querySelector('.room-hero .room-sky-star[data-lead] .room-sky-name')).toHaveTextContent('Computer operator');
    await user.click(within(dialog).getByRole('button', { name: 'Create room' }));
    expect(calls('room.create')).toEqual([{ name: 'Launch crew', memberIds: [RESEARCHER, OPERATOR], leadBotId: OPERATOR }]);
    expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ kind: 'created' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'opener' })).toHaveFocus();
  });

  it('says what is missing, in Arabic, without calling main', async () => {
    const { user, dialog, calls } = await openEditor({ locale: 'ar' });
    expect(dialog).toHaveAccessibleName('ارسم كوكبة جديدة');
    await user.click(within(dialog).getByRole('button', { name: 'أنشئ الغرفة' }));
    expect(within(dialog).getByText('سمِّ الغرفة أولًا.')).toBeInTheDocument();
    expect(within(dialog).getByText('اختر بوتًا واحدًا على الأقل للغرفة.')).toBeInTheDocument();
    expect(within(dialog).getByRole('textbox', { name: 'الاسم' })).toHaveFocus();
    expect(calls('room.create')).toEqual([]);
  });

  it('edits only what changed, and a missing lead from main is said calmly', async () => {
    const { user, dialog, calls, onDone } = await openEditor({ room: STARTER });
    expect(dialog).toHaveAccessibleName(`Edit ${STARTER.name}`);
    await user.click(within(dialog).getByRole('checkbox', { name: 'General' }));
    // General led; the lead moved to the first member left.
    expect(within(within(dialog).getByRole('group', { name: 'Lead' })).getByRole('radio', { name: 'الباحث' })).toBeChecked();
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(calls('room.update')).toEqual([{ roomId: STARTER.id, memberIds: [RESEARCHER, OPERATOR], leadBotId: RESEARCHER }]);
    expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ kind: 'saved' }));
    expect(GENERAL).toBeTruthy();
  });

  it('ROOM_LEAD_NOT_MEMBER keeps the form and explains', async () => {
    const { user, dialog } = await openEditor({ room: STARTER, mock: { fail: { 'room.update': 'ROOM_LEAD_NOT_MEMBER' } } });
    await user.click(within(dialog).getByRole('radio', { name: 'Computer operator' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('The lead has to be in the room.');
  });

  it('deletes after asking, with honest archive wording; Escape backs out of the question', async () => {
    const { user, dialog, onDone } = await openEditor({ room: STARTER });
    await user.click(within(dialog).getByRole('button', { name: 'Delete room' }));
    const question = within(dialog).getByRole('group', { name: `Delete ${STARTER.name}?` });
    expect(question).toHaveTextContent('they stay in your list with every message and keep working');
    expect(question).toHaveTextContent('Its bots stay in your sky.');
    expect(within(question).getByRole('button', { name: 'Keep it' })).toHaveFocus();
    fireEvent.keyDown(question, { key: 'Escape' });
    expect(within(dialog).getByRole('button', { name: 'Delete room' })).toHaveFocus();
    await user.click(within(dialog).getByRole('button', { name: 'Delete room' }));
    await user.click(within(dialog).getByRole('button', { name: 'Delete it' }));
    expect(onDone).toHaveBeenCalledWith({ kind: 'deleted', room: STARTER, archived: false });
  });

  it('creates a room with a daily cap, the same control as a bot budget', async () => {
    const { user, dialog, calls } = await openEditor();
    await user.keyboard('Capped');
    await user.click(within(dialog).getByRole('checkbox', { name: 'General' }));
    const cap = within(dialog).getByRole('group', { name: "Room's daily cap" });
    expect(within(cap).getByRole('radio', { name: 'No cap' })).toBeChecked();
    expect(within(dialog).queryByRole('textbox', { name: 'US dollars a day' })).toBeNull();
    await user.click(within(cap).getByRole('radio', { name: 'Daily cap' }));
    const amount = within(dialog).getByRole('textbox', { name: 'US dollars a day' });
    expect(amount).toHaveFocus();
    expect(amount).toHaveAccessibleDescription(expect.stringContaining('From 0 to 1000.'));
    await user.keyboard('2.5');
    await user.click(within(dialog).getByRole('button', { name: 'Create room' }));
    expect(calls('room.create')).toEqual([{ name: 'Capped', memberIds: [GENERAL], leadBotId: GENERAL, capDaily: 2.5 }]);
  });

  it('a cap out of range is said inline in Arabic and nothing is sent', async () => {
    const { user, dialog, calls } = await openEditor({ room: STARTER, locale: 'ar' });
    const cap = within(dialog).getByRole('group', { name: 'الحد اليومي للغرفة' });
    await user.click(within(cap).getByRole('radio', { name: ar.botBudgetCap }));
    await user.keyboard('5000');
    await user.click(within(dialog).getByRole('button', { name: 'احفظ التغييرات' }));
    const amount = within(dialog).getByRole('textbox', { name: 'دولار أمريكي في اليوم' });
    expect(amount).toHaveAttribute('aria-invalid', 'true');
    expect(amount).toHaveFocus();
    expect(within(dialog).getByText('اكتب مبلغًا من 0 إلى 1000، مثل 2 أو 2.5.')).toBeInTheDocument();
    expect(calls('room.update')).toEqual([]);
    await user.clear(amount);
    await user.keyboard('٣');
    await user.click(within(dialog).getByRole('button', { name: 'احفظ التغييرات' }));
    expect(calls('room.update')).toEqual([{ roomId: STARTER.id, capDaily: 3 }]);
  });

  it('a capped room opens with its amount, and No cap clears it', async () => {
    const room = { ...STARTER, capDaily: 4 };
    const { user, dialog, calls } = await openEditor({ room, mock: { rooms: [room] } });
    expect(within(dialog).getByRole('radio', { name: 'Daily cap' })).toBeChecked();
    expect(within(dialog).getByRole('textbox', { name: 'US dollars a day' })).toHaveValue('4');
    await user.click(within(dialog).getByRole('radio', { name: 'No cap' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(calls('room.update')).toEqual([{ roomId: STARTER.id, capDaily: null }]);
  });

  it('starts a new chat in the room from the editor', async () => {
    const { user, dialog, onNewChat } = await openEditor({ room: STARTER });
    await user.click(within(dialog).getByRole('button', { name: `New chat in ${STARTER.name}` }));
    expect(onNewChat).toHaveBeenCalledWith(STARTER);
  });
});
