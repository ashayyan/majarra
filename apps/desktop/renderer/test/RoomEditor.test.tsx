import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { capOf, RoomEditor, roomDraftFor, roomPatch, roomProblems, settleRoomCap, toggleMember, type RoomEditorDone } from '../src/rooms/RoomEditor';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_ROOMS, type MockBridgeOptions } from '../src/mockBridge';
import type { BotSummary, BridgeChannel, MajarraBridge, RoomSummary } from '../src/bridge';
import en from '../src/i18n/en.json';

const [GENERAL, RESEARCHER, OPERATOR] = SAMPLE_BOTS.map((b) => b.id) as [string, string, string];
const STARTER = SAMPLE_ROOMS[0] as RoomSummary;
/** The same bots with the first one on a key: only then is there money to cap. */
const KEYED: readonly BotSummary[] = SAMPLE_BOTS.map((b, i) => (i === 0 ? { ...b, engine: 'openai' as const } : b));

function Harness(props: { bridge: MajarraBridge; bots: readonly BotSummary[]; room: RoomSummary | null; onDone: (d: RoomEditorDone) => void; onNewChat: (r: RoomSummary) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        opener
      </button>
      {open && (
        <RoomEditor
          bridge={props.bridge}
          room={props.room}
          bots={props.bots}
          onDone={props.onDone}
          onClose={() => setOpen(false)}
          onNewChat={props.onNewChat}
        />
      )}
    </>
  );
}

async function openEditor(opts: { room?: RoomSummary | null; mock?: MockBridgeOptions; bots?: readonly BotSummary[] } = {}) {
  const mock = createMockBridge(opts.mock);
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  const onDone = vi.fn<(d: RoomEditorDone) => void>();
  const onNewChat = vi.fn<(r: RoomSummary) => void>();
  const user = userEvent.setup();
  render(<Harness bridge={bridge} bots={opts.bots ?? SAMPLE_BOTS} room={opts.room ?? null} onDone={onDone} onNewChat={onNewChat} />);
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
    expect(capOf({ ...base, cap: '2.5' })).toBe(2.5);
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
  it('creates a room: name, members in a row in the order picked, the lead chosen in the row', async () => {
    const { user, dialog, onDone, calls } = await openEditor();
    expect(dialog).toHaveAccessibleName(en.roomEditorNew);
    expect(within(dialog).getByRole('textbox', { name: 'Name' })).toHaveFocus();
    await user.keyboard('Launch crew');
    expect(within(dialog).getByText(en.roomSkyEmpty)).toBeInTheDocument();
    // Picked last first: the row keeps the order they were picked in, not the order of the list.
    await user.click(within(dialog).getByRole('checkbox', { name: 'Computer operator' }));
    await user.click(within(dialog).getByRole('checkbox', { name: 'Researcher' }));
    expect(within(dialog).getByText('2 of your bots; Computer operator leads.')).toBeInTheDocument();
    const row = within(dialog).getByRole('group', { name: en.roomLeadLabel });
    expect(within(row).getAllByRole('radio').map((r) => r.closest('label')?.textContent)).toEqual(['Computer operator', 'Researcher']);
    expect(row.querySelectorAll('.planet')).toHaveLength(2);
    expect(row).toHaveAccessibleDescription(en.roomLeadHint);
    // The lead is one of the members; press the other.
    await user.click(within(row).getByRole('radio', { name: 'Researcher' }));
    expect(within(dialog).getByText('2 of your bots; Researcher leads.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Create room' }));
    expect(calls('room.create')).toEqual([{ name: 'Launch crew', memberIds: [OPERATOR, RESEARCHER], leadBotId: RESEARCHER }]);
    expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ kind: 'created' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'opener' })).toHaveFocus();
  });

  it('says what is missing without calling main', async () => {
    const { user, dialog, calls } = await openEditor({});
    expect(dialog).toHaveAccessibleName(en.roomEditorNew);
    await user.click(within(dialog).getByRole('button', { name: 'Create room' }));
    expect(within(dialog).getByText('Give the room a name first.')).toBeInTheDocument();
    expect(within(dialog).getByText('Pick at least one bot for the room.')).toBeInTheDocument();
    expect(within(dialog).getByRole('textbox', { name: en.roomNameLabel })).toHaveFocus();
    expect(calls('room.create')).toEqual([]);
  });

  it('edits only what changed, and a missing lead from main is said calmly', async () => {
    const { user, dialog, calls, onDone } = await openEditor({ room: STARTER });
    expect(dialog).toHaveAccessibleName(`Edit ${STARTER.name}`);
    await user.click(within(dialog).getByRole('checkbox', { name: 'General' }));
    // General led; the lead moved to the first member left.
    expect(within(within(dialog).getByRole('group', { name: 'Lead' })).getByRole('radio', { name: 'Researcher' })).toBeChecked();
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
    expect(question).toHaveTextContent('Its bots stay too.');
    expect(within(question).getByRole('button', { name: 'Keep it' })).toHaveFocus();
    fireEvent.keyDown(question, { key: 'Escape' });
    expect(within(dialog).getByRole('button', { name: 'Delete room' })).toHaveFocus();
    await user.click(within(dialog).getByRole('button', { name: 'Delete room' }));
    await user.click(within(dialog).getByRole('button', { name: 'Delete it' }));
    expect(onDone).toHaveBeenCalledWith({ kind: 'deleted', room: STARTER, archived: false });
  });

  it('with a bot on a key it takes a daily cap, the same control as a bot has', async () => {
    const { user, dialog, calls } = await openEditor({ bots: KEYED });
    await user.keyboard('Capped');
    expect(within(dialog).queryByRole('group', { name: en.roomCapLabel })).toBeNull();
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

  it('a cap out of range is said inline and nothing is sent', async () => {
    const { user, dialog, calls } = await openEditor({ room: STARTER, bots: KEYED });
    const cap = within(dialog).getByRole('group', { name: "Room's daily cap" });
    await user.click(within(cap).getByRole('radio', { name: en.botBudgetCap }));
    await user.keyboard('5000');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    const amount = within(dialog).getByRole('textbox', { name: 'US dollars a day' });
    expect(amount).toHaveAttribute('aria-invalid', 'true');
    expect(amount).toHaveFocus();
    expect(within(dialog).getByText('Write an amount from 0 to 1000, like 2 or 2.5.')).toBeInTheDocument();
    expect(calls('room.update')).toEqual([]);
    await user.clear(amount);
    await user.keyboard('3');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(calls('room.update')).toEqual([{ roomId: STARTER.id, capDaily: 3 }]);
  });

  it('a capped room opens with its amount, and No cap clears it', async () => {
    const room = { ...STARTER, capDaily: 4 };
    const { user, dialog, calls } = await openEditor({ room, bots: KEYED, mock: { rooms: [room] } });
    expect(within(dialog).getByRole('radio', { name: 'Daily cap' })).toBeChecked();
    expect(within(dialog).getByRole('textbox', { name: 'US dollars a day' })).toHaveValue('4');
    await user.click(within(dialog).getByRole('radio', { name: 'No cap' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(calls('room.update')).toEqual([{ roomId: STARTER.id, capDaily: null }]);
  });

  it('a room whose bots all run on plans has no money cap to set', async () => {
    const { dialog } = await openEditor({ room: STARTER });
    expect(within(dialog).queryByRole('radio', { name: en.botBudgetCap })).toBeNull();
    expect(within(dialog).queryByText(/\$/)).toBeNull();
  });

  it('a cap from before is kept there, said in words, and goes only when the person removes it', async () => {
    const room = { ...STARTER, capDaily: 4 };
    const { user, dialog, calls } = await openEditor({ room, mock: { rooms: [room] } });
    expect(within(dialog).getByText(en.roomCapKept.replace('{amount}', '4'))).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: en.botCapRemove }));
    expect(within(dialog).queryByRole('button', { name: en.botCapRemove })).toBeNull();
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(calls('room.update')).toEqual([{ roomId: STARTER.id, capDaily: null }]);
  });

  it('a half-typed cap leaves with the last bot that spends money', () => {
    const draft = { name: 'ok', memberIds: ['x'], leadId: 'x', noCap: false, cap: 'two' };
    expect(settleRoomCap(draft, false)).toMatchObject({ noCap: true, cap: '' });
    expect(settleRoomCap(draft, true)).toEqual(draft);
    expect(settleRoomCap({ ...draft, cap: '2' }, false)).toMatchObject({ noCap: false, cap: '2' });
  });

  it('a bot on OpenCode has no cap to set, and says where its spending is limited', async () => {
    const { dialog } = await openEditor({ room: STARTER, bots: SAMPLE_BOTS.map((b) => ({ ...b, engine: 'opencode' as const })) });
    expect(within(dialog).queryByRole('radio', { name: en.botBudgetCap })).toBeNull();
    expect(within(dialog).getByText(en.openCodeSpending)).toBeInTheDocument();
  });

  it('with no bots it leads to the first one', async () => {
    const onAddBot = vi.fn();
    const onClose = vi.fn();
    render(<RoomEditor bridge={createMockBridge()} room={null} bots={[]} onDone={vi.fn()} onClose={onClose} onAddBot={onAddBot} />);
    await userEvent.setup().click(screen.getByRole('button', { name: en.roomAddBot }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onAddBot).toHaveBeenCalledOnce();
  });

  it('with no bots it says to add one first, and cannot be created', async () => {
    const { user, dialog, calls } = await openEditor({ bots: [] });
    expect(within(dialog).getByText(en.roomNeedsBots)).toBeInTheDocument();
    const create = within(dialog).getByRole('button', { name: en.roomCreate });
    expect(create).toHaveAttribute('aria-disabled', 'true');
    await user.type(within(dialog).getByRole('textbox', { name: en.roomNameLabel }), 'Empty');
    await user.click(create);
    expect(calls('room.create')).toEqual([]);
  });

  it('starts a new chat in the room from the editor', async () => {
    const { user, dialog, onNewChat } = await openEditor({ room: STARTER });
    await user.click(within(dialog).getByRole('button', { name: `New chat in ${STARTER.name}` }));
    expect(onNewChat).toHaveBeenCalledWith(STARTER);
  });
});
