/** A pasted key is held wherever the person writes words that are kept: a first message, a goal, a bot, a routine, a chat's name, a skill. */
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BotEditor } from '../src/bots/BotEditor';
import type { BridgeChannel, MajarraBridge, RoutineSummary } from '../src/bridge';
import { ChatView } from '../src/chat/ChatView';
import { RenameField } from '../src/chat/RenameField';
import { fillTemplate } from '../src/galaxy/model';
import en from '../src/i18n/en.json';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_ROOMS, SAMPLE_ROUTINES } from '../src/mockBridge';
import { RoutineEditor } from '../src/routines/RoutineEditor';
import { SkillsSection } from '../src/skills/SkillsSection';
import { startTeamGoal } from '../src/teams/api';
import type { ModelTeamView } from '../src/teams/model';

const KEY = ['gh', 'p_'].join('') + 'a1B2'.repeat(9);
const NAMED = fillTemplate(en.godKeyInDraft, { name: 'my-key' });

function bridgeOf() {
  const mock = createMockBridge({ bots: SAMPLE_BOTS, routines: SAMPLE_ROUTINES, reply: 'manual', jobs: [] });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const calls = (channel: BridgeChannel) => invoke.mock.calls.filter(([c]) => c === channel).map(([, p]) => p as Record<string, unknown>);
  return { mock, bridge: { ...mock, invoke } as MajarraBridge, calls, user: userEvent.setup() };
}
const write = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } });
const press = (user: ReturnType<typeof userEvent.setup>, name: string) => user.click(screen.getByRole('button', { name }));

describe('the first message of a new chat', () => {
  const open = async () => {
    const all = bridgeOf();
    render(<ChatView bridge={all.bridge} threadId={null} />);
    const box = await screen.findByRole('textbox', { name: en.chatPromptLabel });
    return { ...all, box };
  };

  it('no chat is made while the words hold a key, and it is called after the clean ones', async () => {
    const { user, calls, box, bridge } = await open();
    write(box, `Deploy with ${KEY}`);
    await press(user, en.chatSend);
    expect(await screen.findByText(en.godHeldTitle)).toBeInTheDocument();
    expect(await bridge.invoke('thread.list', {})).toEqual({ ok: true, data: [] });
    expect(calls('thread.send')).toEqual([]);
    await press(user, en.godKeyMove);
    await waitFor(() => expect(box).toHaveValue(`Deploy with ${NAMED}`));
    await press(user, en.chatSend);
    await waitFor(() => expect(calls('thread.send')).toEqual([expect.objectContaining({ text: `Deploy with ${NAMED}` })]));
    expect(calls('thread.create').at(-1)).toEqual({ title: `Deploy with ${NAMED}`.slice(0, 60) });
  });

  it('a key past the cut of the name is found too, and "as it is" makes the chat', async () => {
    const { user, calls, box } = await open();
    const words = `Deploy it ${'and wait '.repeat(8)}with ${KEY}`;
    write(box, words);
    await press(user, en.chatSend);
    await screen.findByText(en.godHeldTitle);
    expect(calls('thread.create')).toEqual([{ title: words.slice(0, 60), words }]);
    await press(user, en.godSendAsIs);
    await waitFor(() => expect(calls('thread.send')).toEqual([expect.objectContaining({ text: words, secretOk: true })]));
    expect(calls('thread.create').at(-1)).toEqual({ title: words.slice(0, 60), words, secretOk: true });
  });

  it('a goal gets the same choice, in a new chat', async () => {
    const { user, calls, box, bridge } = await open();
    await user.click(await screen.findByRole('button', { name: en.agentsGoalMode }));
    write(box, `Ship with ${KEY}`);
    await press(user, en.agentsGoalSend);
    expect(await screen.findByText(en.godHeldTitle)).toBeInTheDocument();
    expect(screen.queryByText(en.agentsGoalFailed)).toBeNull();
    expect(await bridge.invoke('thread.list', {})).toEqual({ ok: true, data: [] });
    await press(user, en.godSendAsIs);
    await waitFor(() => expect(calls('job.start')).toEqual([expect.objectContaining({ goal: `Ship with ${KEY}`, persist: true, secretOk: true })]));
    expect(calls('thread.send')).toEqual([]);
  });
});

it('a goal gets the same choice in a chat that is there', async () => {
  const { bridge, calls, user } = bridgeOf();
  const made = (await bridge.invoke('thread.create', { title: 'Shop' })) as { data: { id: string } };
  render(<ChatView bridge={bridge} threadId={made.data.id} />);
  await user.click(await screen.findByRole('button', { name: en.agentsGoalMode }));
  write(screen.getByRole('textbox', { name: en.chatPromptLabel }), `Ship with ${KEY}`);
  await press(user, en.agentsGoalSend);
  expect(await screen.findByText(en.godHeldTitle)).toBeInTheDocument();
  expect(screen.queryByText(en.agentsGoalFailed)).toBeNull();
  await press(user, en.godSendAsIs);
  await waitFor(() => expect(calls('job.start').at(-1)).toMatchObject({ goal: `Ship with ${KEY}`, secretOk: true }));
});

describe('while a bot works', () => {
  const atWork = async () => {
    const all = bridgeOf();
    const made = (await all.bridge.invoke('thread.create', { title: 'Shop' })) as { data: { id: string } };
    const threadId = made.data.id;
    render(<ChatView bridge={all.bridge} threadId={threadId} />);
    const box = await screen.findByRole('textbox', { name: en.chatPromptLabel });
    write(box, 'Start');
    await press(all.user, en.chatSend);
    await waitFor(() => expect(all.calls('thread.send')).toHaveLength(1));
    const emit = (event: Record<string, unknown>) => act(() => all.mock.emit({ threadId, event: { runId: 'run-1', ...event } }));
    emit({ type: 'tool_call', seq: 0, toolCallId: 'c1', name: 'Bash', input: { command: 'dir' } });
    return { ...all, box, emit };
  };
  const waits = (words: string) => within(screen.getByTestId('chat-queue')).findByText(words);

  it('a message for later is held for its key, with the same two ways on as a message sent now', async () => {
    const { user, calls, box } = await atWork();
    write(box, `Then use ${KEY}`);
    await user.type(box, '{Enter}');
    expect(await screen.findByText(en.godHeldTitle)).toBeInTheDocument();
    expect(screen.queryByText(en.chatQueueFailed)).toBeNull();
    expect(box).toHaveValue(`Then use ${KEY}`);
    await press(user, en.godKeyMove);
    await waitFor(() => expect(box).toHaveValue(`Then use ${NAMED}`));
    await user.type(box, '{Enter}');
    expect(await waits(`Then use ${NAMED}`)).toBeInTheDocument();
    // The next key is a new question, and goes only with a yes.
    write(box, `And ${KEY}`);
    expect(screen.queryByText(en.godHeldTitle)).toBeNull();
    await user.type(box, '{Enter}');
    await user.click(await screen.findByRole('button', { name: en.godSendAsIs }));
    expect(await waits(`And ${KEY}`)).toBeInTheDocument();
    expect(calls('thread.queue.add').map((p) => p.secretOk)).toEqual([undefined, undefined, undefined, true]);
    expect(screen.queryByText(en.godHeldTitle)).toBeNull();
    expect(box).toHaveValue('');
  });

  it('a note to the bot at work goes to that bot when the person sends it as it is, not to the queue', async () => {
    const { user, calls, box } = await atWork();
    write(box, `Use ${KEY}`);
    await press(user, en.chatSteer);
    await user.click(await screen.findByRole('button', { name: en.godSendAsIs }));
    await waitFor(() => expect(box).toHaveValue(''));
    expect(calls('thread.queue.steer').map((p) => p.secretOk)).toEqual([undefined, true]);
    expect(calls('thread.queue.add')).toEqual([]);
    expect(screen.queryByText(en.godHeldTitle)).toBeNull();
  });

  it('a note held while the bot finished goes as the next message', async () => {
    const { user, calls, box, emit } = await atWork();
    write(box, `Use ${KEY}`);
    await press(user, en.chatSteer);
    await screen.findByText(en.godHeldTitle);
    emit({ type: 'result', seq: 1, status: 'completed' });
    await press(user, en.godSendAsIs);
    await waitFor(() => expect(calls('thread.send').at(-1)).toMatchObject({ text: `Use ${KEY}`, secretOk: true }));
    expect(screen.queryByText(en.godHeldTitle)).toBeNull();
    // Written again later, it is asked about again and not before.
    write(box, `Use ${KEY}`);
    expect(screen.queryByText(en.godHeldTitle)).toBeNull();
  });

  it('new words for a message that waits can have their key moved to the vault too', async () => {
    const { user, calls, box } = await atWork();
    await user.type(box, 'then this{Enter}');
    await user.click(await screen.findByRole('button', { name: fillTemplate(en.chatQueueEditOne, { text: 'then this' }) }));
    const field = screen.getByRole('textbox', { name: en.chatQueueEditLabel });
    write(field, `Use ${KEY}`);
    await user.type(field, '{Enter}');
    expect(await screen.findByText(en.godHeldTitle)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.godSendAsIs })).toBeInTheDocument();
    await press(user, en.godKeyMove);
    await waitFor(() => expect(field).toHaveValue(`Use ${NAMED}`));
    await user.type(field, '{Enter}');
    expect(await waits(`Use ${NAMED}`)).toBeInTheDocument();
    expect(calls('thread.queue.edit').at(-1)).not.toHaveProperty('secretOk');
  });
});

it("a team's goal as it is makes its chat as well", async () => {
  const { bridge, calls } = bridgeOf();
  const team = { id: 'x', name: 'Shop team', botId: SAMPLE_BOTS[0]?.id } as ModelTeamView;
  expect(await startTeamGoal(bridge, team, `Ship with ${KEY}`)).toEqual({ ok: false, code: 'SECRET_IN_TEXT' });
  await startTeamGoal(bridge, team, `Ship with ${KEY}`, true);
  expect(calls('thread.create').map((p) => p.secretOk)).toEqual([undefined, true]);
});

describe('a bot', () => {
  const open = () => {
    const all = bridgeOf();
    const onDone = vi.fn();
    render(<BotEditor bridge={all.bridge} bot={null} bots={SAMPLE_BOTS} onDone={onDone} onClose={() => undefined} onNewChat={() => undefined} />);
    return { ...all, onDone };
  };

  it('its role is not saved with a key until the person moves it or says so', async () => {
    const { user, calls, onDone } = open();
    write(screen.getByRole('textbox', { name: en.botNameLabel }), 'Deployer');
    write(screen.getByRole('textbox', { name: en.botRoleLabel }), `Push with ${KEY}`);
    await press(user, en.botCreate);
    expect(await screen.findByText(en.keyHeldSave)).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
    await press(user, en.godKeyMove);
    await waitFor(() => expect(screen.getByRole('textbox', { name: en.botRoleLabel })).toHaveValue(`Push with ${NAMED}`));
    expect(screen.getByText(fillTemplate(en.keyMovedSave, { name: 'my-key' }))).toBeInTheDocument();
    await press(user, en.botCreate);
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(calls('bot.create').at(-1)).toMatchObject({ rolePrompt: `Push with ${NAMED}` });
    expect(calls('bot.create').at(-1)).not.toHaveProperty('secretOk');
  });

  it('saves it as it is when the person says so, and the notice goes when the words change', async () => {
    const { user, calls, onDone } = open();
    write(screen.getByRole('textbox', { name: en.botNameLabel }), 'Deployer');
    const role = screen.getByRole('textbox', { name: en.botRoleLabel });
    write(role, `Push with ${KEY}`);
    await press(user, en.botCreate);
    await screen.findByText(en.keyHeldSave);
    write(role, 'Push with the repository-token');
    expect(screen.queryByText(en.keyHeldSave)).toBeNull();
    write(role, `Push with ${KEY}`);
    await press(user, en.botCreate);
    await user.click(await screen.findByRole('button', { name: en.keySaveAsIs }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(calls('bot.create').at(-1)).toMatchObject({ rolePrompt: `Push with ${KEY}`, secretOk: true });
  });

  it('a draft from the words is held the same way', async () => {
    const { user, calls } = open();
    write(screen.getByRole('textbox', { name: en.botDescribeLabel }), `A bot that pushes with ${KEY}`);
    await press(user, en.botDraftIt);
    expect(await screen.findByText(en.godHeldTitle)).toBeInTheDocument();
    expect(screen.queryByText(en.botDraftError)).toBeNull();
    await press(user, en.godSendAsIs);
    await waitFor(() => expect(calls('bot.draft').at(-1)).toEqual({ description: `A bot that pushes with ${KEY}`, secretOk: true }));
  });
});

it("a routine's message is not saved with a key until the person moves it or says so", async () => {
  const { bridge, calls, user } = bridgeOf();
  const onDone = vi.fn();
  render(<RoutineEditor bridge={bridge} routine={SAMPLE_ROUTINES[0] as RoutineSummary} bots={SAMPLE_BOTS} rooms={SAMPLE_ROOMS} onDone={onDone} onClose={() => undefined} />);
  const message = screen.getByRole('textbox', { name: en.routinePromptLabel });
  write(message, `Push with ${KEY}`);
  await press(user, en.botSave);
  expect(await screen.findByText(en.keyHeldSave)).toBeInTheDocument();
  await press(user, en.godKeyMove);
  await waitFor(() => expect(message).toHaveValue(`Push with ${NAMED}`));
  write(message, `Push with ${KEY}`);
  await press(user, en.botSave);
  await user.click(await screen.findByRole('button', { name: en.keySaveAsIs }));
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  expect(calls('routine.update').at(-1)).toMatchObject({ prompt: `Push with ${KEY}`, secretOk: true });
});

it("a chat's name says why it can't hold a key", async () => {
  const { bridge, user } = bridgeOf();
  const onDone = vi.fn();
  render(<RenameField bridge={bridge} chat={{ id: 'c1', title: 'Shop' }} onDone={onDone} />);
  const box = screen.getByRole('textbox');
  write(box, KEY);
  await user.type(box, '{Enter}');
  expect(await screen.findByRole('alert')).toHaveTextContent(en.chatRenameKey);
  expect(onDone).not.toHaveBeenCalled();
});

it("a skill's words say why they can't hold a key", async () => {
  const { bridge, calls, user } = bridgeOf();
  render(<SkillsSection bridge={bridge} botId={null} />);
  await user.click(await screen.findByRole('button', { name: new RegExp(`^${en.skillNew}`) }));
  write(screen.getByLabelText(new RegExp(en.skillWriteLabel.slice(0, 20))), `Push it\nUse ${KEY}`);
  await press(user, en.skillDraft);
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent(en.skillProblemSecret);
  expect(within(alert).queryByText(en.skillDraftError)).toBeNull();
  expect(calls('skills.draft')).toHaveLength(1);
});
