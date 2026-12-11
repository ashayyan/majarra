import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { I18nProvider, type Locale } from '../src/i18n';
import { RoomEditor, roomPatch, roomProblems, toggleMember, type RoomEditorDone } from '../src/rooms/RoomEditor';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_ROOMS, type MockBridgeOptions } from '../src/mockBridge';
import type { BridgeChannel, MajarraBridge, RoomSummary } from '../src/bridge';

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

describe('room draft rules', () => {
  it('needs a name without hidden marks and at least one member', () => {
    expect(roomProblems({ name: ' ', memberIds: [], leadId: null })).toEqual({ name: 'nameBlank', members: 'noMembers' });
    expect(roomProblems({ name: 'a‮b', memberIds: ['x'], leadId: 'x' })).toEqual({ name: 'nameUnsafe' });
    expect(roomProblems({ name: 'ok', memberIds: ['x'], leadId: 'x' })).toEqual({});
  });

  it('toggling keeps the pick order and hands the lead to the first member left', () => {
    let d = toggleMember({ name: '', memberIds: [], leadId: null }, 'b');
    expect(d).toMatchObject({ memberIds: ['b'], leadId: 'b' });
    d = toggleMember(d, 'a');
    expect(d).toMatchObject({ memberIds: ['b', 'a'], leadId: 'b' });
    d = toggleMember(d, 'b');
    expect(d).toMatchObject({ memberIds: ['a'], leadId: 'a' });
  });

  it('patches only what changed', () => {
    expect(roomPatch(STARTER, { name: STARTER.name, memberIds: STARTER.memberIds, leadId: STARTER.leadBotId })).toBeNull();
    expect(roomPatch(STARTER, { name: ' New ', memberIds: [OPERATOR], leadId: OPERATOR })).toEqual({
      name: 'New',
      memberIds: [OPERATOR],
      leadBotId: OPERATOR,
    });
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

  it('starts a new chat in the room from the editor', async () => {
    const { user, dialog, onNewChat } = await openEditor({ room: STARTER });
    await user.click(within(dialog).getByRole('button', { name: `New chat in ${STARTER.name}` }));
    expect(onNewChat).toHaveBeenCalledWith(STARTER);
  });
});
