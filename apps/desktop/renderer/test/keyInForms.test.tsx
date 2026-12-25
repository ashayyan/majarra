/** A form that keeps what the person writes says why a pasted key was not saved, and never "Try again". */
import { describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AccountsSection } from '../src/accounts/AccountsSection';
import { OfferedApprovalCard } from '../src/approval/OfferedApprovalCard';
import { YesRulesSection } from '../src/approval/YesRulesSection';
import { BotEditor } from '../src/bots/BotEditor';
import { BoardsScreen } from '../src/boards/BoardsScreen';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import { CodePanel, useWorktree } from '../src/code/CodePanel';
import { SavedPrompts } from '../src/chat/SavedPrompts';
import { connectErrorKey } from '../src/connections/api';
import { localErrorKey } from '../src/connections/localMcpApi';
import { fillTemplate } from '../src/galaxy/model';
import { HELD } from '../src/godmode/HeldKey';
import { NeverRulesSection } from '../src/godmode/NeverRulesSection';
import en from '../src/i18n/en.json';
import { MemoryPanel } from '../src/memory/MemoryPanel';
import { SAMPLE_TEAM } from '../src/mock/orchestra';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_MEMORY, SAMPLE_THREADS, type MockBridgeOptions } from '../src/mockBridge';
import { RoomEditor } from '../src/rooms/RoomEditor';
import { LearnedSection } from '../src/settings/LearnedSection';
import { MachinesSection } from '../src/settings/MachinesSection';
import { TeamCheck } from '../src/teams/TeamCheck';
import { TeamScreen } from '../src/teams/TeamScreen';

vi.mock('../src/godmode/ready', () => ({ GOD_READY: true }));

const KEY = ['gh', 'p_'].join('') + 'a1B2'.repeat(9);
const WORDS = `Deploy with ${KEY}`;
const NAMED = `Deploy with ${fillTemplate(en.godKeyInDraft, { name: 'my-key' })}`;

function bridgeOf(options: MockBridgeOptions = {}) {
  const mock = createMockBridge({ bots: SAMPLE_BOTS, threads: SAMPLE_THREADS, ...options });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const calls = (channel: BridgeChannel) => invoke.mock.calls.filter(([c]) => c === channel).map(([, p]) => p as Record<string, unknown>);
  return { bridge: { ...mock, invoke } as MajarraBridge, calls, user: userEvent.setup() };
}
const write = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } });
type User = ReturnType<typeof userEvent.setup>;
const press = (user: User, name: string | RegExp) => user.click(screen.getByRole('button', { name }));

describe('words a bot reads: move the key to the vault, or save them as they are', () => {
  const memory = async () => {
    const all = bridgeOf();
    render(<MemoryPanel bridge={all.bridge} onClose={() => undefined} />);
    const [fact] = SAMPLE_MEMORY.filter((f) => f.scope === 'user' && f.supersededBy === null);
    const row = (await screen.findByText(fact?.text ?? '')).closest('li') as HTMLElement;
    return { ...all, id: fact?.id, row };
  };

  it('a new memory', async () => {
    const { user, calls } = await memory();
    const box = screen.getByRole('textbox', { name: en.memoryAddLabel });
    write(box, WORDS);
    await press(user, en.memoryAdd);
    expect(await screen.findByText(en.keyHeldSave)).toBeInTheDocument();
    expect(screen.queryByText(en.memoryAddError)).toBeNull();
    await press(user, en.godKeyMove);
    await waitFor(() => expect(box).toHaveValue(NAMED));
    await press(user, en.memoryAdd);
    await waitFor(() => expect(box).toHaveValue(''));
    expect(calls('memory.add')).toEqual([{ scope: 'user', text: WORDS }, { scope: 'user', text: NAMED }]);

    write(box, WORDS);
    await press(user, en.memoryAdd);
    await user.click(await screen.findByRole('button', { name: en.keySaveAsIs }));
    await waitFor(() => expect(box).toHaveValue(''));
    expect(calls('memory.add').at(-1)).toEqual({ scope: 'user', text: WORDS, secretOk: true });
    expect(screen.queryByText(en.keyHeldSave)).toBeNull();
  });

  it('a memory that is changed', async () => {
    const { user, calls, id, row } = await memory();
    await user.click(within(row).getByRole('button', { name: en.memoryEdit }));
    write(screen.getByRole('textbox', { name: en.memoryEditLabel }), WORDS);
    await press(user, en.memorySave);
    expect(await screen.findByText(en.keyHeldSave)).toBeInTheDocument();
    expect(screen.queryByText(en.memoryEditError)).toBeNull();
    await press(user, en.keySaveAsIs);
    expect(await screen.findByText(WORDS)).toBeInTheDocument();
    expect(calls('memory.update')).toEqual([{ id, text: WORDS }, { id, text: WORDS, secretOk: true }]);
  });

  it('a learned fact in the words of the person', async () => {
    const { bridge, user, calls } = bridgeOf({
      learn: { proposals: [{ id: 'p1', kind: 'memory', scope: 'user', botName: null, text: 'Likes numbers', skillName: null, skillSteps: null, updatesSkill: false, threadId: 't1', createdAt: '2026-12-12T12:00:00.000Z', action: 'add', before: null, outside: false }] },
    });
    render(<LearnedSection bridge={bridge} />);
    await user.click(await screen.findByRole('button', { name: en.learnEdit }));
    write(screen.getByRole('textbox', { name: en.learnEditLabel }), WORDS);
    await press(user, en.learnKeepEdited);
    expect(await screen.findByText(en.keyHeldSave)).toBeInTheDocument();
    expect(screen.queryByText(en.learnSaveFailed)).toBeNull();
    await press(user, en.keySaveAsIs);
    expect(await screen.findByText(en.learnKept)).toBeInTheDocument();
    expect(calls('learn.keep')).toEqual([{ id: 'p1', text: WORDS }, { id: 'p1', text: WORDS, secretOk: true }]);
  });

  it('a team', async () => {
    const { bridge, user, calls } = bridgeOf();
    render(<TeamScreen bridge={bridge} bots={SAMPLE_BOTS} onClose={() => undefined} onStarted={() => undefined} />);
    await press(user, en.teamNew);
    write(await screen.findByRole('textbox', { name: en.teamName }), KEY);
    await press(user, en.teamSave);
    expect(await screen.findByText(en.teamSecret)).toBeInTheDocument();
    expect(screen.queryByText(en.teamErrorSave)).toBeNull();
    await press(user, en.keySaveAsIs);
    expect(await screen.findByText(en.teamSavedNote)).toBeInTheDocument();
    expect(calls('team.save').map((p) => p.secretOk)).toEqual([undefined, true]);
  });

  it('a team kept with a key, when God mode adds a backup to it', async () => {
    const threads = SAMPLE_THREADS.map((x) => ({ ...x, teamId: SAMPLE_TEAM.id }));
    const { bridge, user, calls } = bridgeOf({ threads });
    const kept = { ...SAMPLE_TEAM, roles: SAMPLE_TEAM.roles.map((r, i) => (i === 0 ? { ...r, part: WORDS } : r)) };
    const invoke = vi.fn(async (channel: BridgeChannel, payload: unknown) => {
      if (channel === 'team.list') return { ok: true, data: { teams: [kept] } };
      if (channel === 'team.check') return { ok: true, data: { problems: [{ roleId: SAMPLE_TEAM.roles[0]?.id, code: 'ENGINE_NOT_UNATTENDED', backup: null }] } };
      return bridge.invoke(channel, payload as never);
    }) as unknown as MajarraBridge['invoke'];
    render(<TeamCheck bridge={{ ...bridge, invoke }} threadId={threads[0]?.id ?? ''} minutes={480} onCheck={() => undefined} />);
    await user.click(await screen.findByRole('button', { name: new RegExp(`^${en.teamAwayAdd.split('{')[0] ?? ''}`) }));
    expect(await screen.findByText(en.keyHeldSave)).toBeInTheDocument();
    expect(screen.queryByText(en.teamErrorSave)).toBeNull();
    await press(user, en.keySaveAsIs);
    await waitFor(() => expect(calls('team.save').map((p) => p.secretOk)).toEqual([undefined, true]));
  });
});

describe('a new team that is used at once, with a key in it', () => {
  const begin = async (name: string, message: string) => {
    const all = bridgeOf();
    const onStarted = vi.fn();
    render(<TeamScreen bridge={all.bridge} bots={SAMPLE_BOTS} onClose={() => undefined} onStarted={onStarted} />);
    await press(all.user, en.teamNew);
    write(await screen.findByRole('textbox', { name: en.teamName }), name);
    write(screen.getByRole('textbox', { name: en.teamGoal }), message);
    await press(all.user, en.teamRun);
    return { ...all, onStarted };
  };

  it('is saved once when the message goes as it is', async () => {
    const { user, calls, onStarted } = await begin('Launch crew', WORDS);
    await press(user, await screen.findByText(en.teamGoalSecret).then(() => en.teamGoalSecretOk));
    await waitFor(() => expect(onStarted).toHaveBeenCalled());
    expect(calls('team.save')).toHaveLength(1);
    const ids = calls('team.run').map((p) => p.teamId);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(1);
  });

  it('is saved once when both the team and the message go as they are', async () => {
    const { user, calls, onStarted } = await begin(KEY, WORDS);
    await user.click(await screen.findByRole('button', { name: en.keySaveAsIs }));
    await user.click(await screen.findByRole('button', { name: en.teamGoalSecretOk }));
    await waitFor(() => expect(onStarted).toHaveBeenCalled());
    // The first was refused.
    expect(calls('team.save').map((p) => p.secretOk)).toEqual([undefined, true]);
    expect(new Set(calls('team.run').map((p) => p.teamId)).size).toBe(1);
  });
});

describe('a name or a note: the reason, and nothing is saved', () => {
  it('a room', async () => {
    const { bridge, user } = bridgeOf();
    render(<RoomEditor bridge={bridge} room={null} bots={SAMPLE_BOTS} onDone={() => undefined} onClose={() => undefined} />);
    write(screen.getByRole('textbox', { name: en.roomNameLabel }), `Key ${KEY}`);
    await user.click(screen.getByRole('checkbox', { name: new RegExp(SAMPLE_BOTS[0]?.name ?? '') }));
    await press(user, en.roomCreate);
    expect(await screen.findByText(en.keyOutToSave)).toBeInTheDocument();
    expect(screen.queryByText(en.roomSaveError)).toBeNull();
  });

  it('a board', async () => {
    const { bridge } = bridgeOf();
    render(<BoardsScreen bridge={bridge} onClose={() => undefined} open="new" bots={[]} onOpenThread={() => undefined} onNewRoutine={() => undefined} onDraft={() => undefined} />);
    const name = await screen.findByRole('textbox', { name: en.boardName });
    write(name, WORDS);
    fireEvent.submit(name.closest('form') as HTMLFormElement);
    expect(await screen.findByRole('alert')).toHaveTextContent(en.keyOutToSave);
  });

  it('an account', async () => {
    const { bridge, user } = bridgeOf();
    render(<AccountsSection bridge={bridge} />);
    await user.click(await screen.findByText(en.accAdd));
    write(screen.getByLabelText(en.accAddName), KEY);
    await press(user, en.accAddButton);
    expect(await screen.findByText(en.keyOutToSave)).toBeInTheDocument();
    expect(screen.queryByText(en.accSaveFailed)).toBeNull();
  });

  it('a bot and a team, when the yes to the words does not cover the name of a model', async () => {
    const { bridge, user, calls } = bridgeOf({ fail: { 'bot.update': HELD, 'team.save': HELD } });
    const view = render(<BotEditor bridge={bridge} bot={SAMPLE_BOTS[0] ?? null} bots={SAMPLE_BOTS} onDone={() => undefined} onClose={() => undefined} />);
    write(screen.getByRole('textbox', { name: en.botNameLabel }), 'Deployer');
    await press(user, en.botSave);
    await user.click(await screen.findByRole('button', { name: en.keySaveAsIs }));
    expect(await screen.findByText(en.keyOutToSave)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.keySaveAsIs })).toBeNull();
    expect(calls('bot.update').map((p) => p.secretOk)).toEqual([undefined, true]);
    view.unmount();

    render(<TeamScreen bridge={bridge} bots={SAMPLE_BOTS} onClose={() => undefined} onStarted={() => undefined} />);
    await press(user, en.teamNew);
    write(await screen.findByRole('textbox', { name: en.teamName }), 'Launch');
    await press(user, en.teamSave);
    await user.click(await screen.findByRole('button', { name: en.keySaveAsIs }));
    expect(await screen.findByText(en.keyOutToSave)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.keySaveAsIs })).toBeNull();
  });

  it('a machine', async () => {
    const { bridge, user } = bridgeOf();
    render(<MachinesSection bridge={bridge} />);
    await user.click(await screen.findByRole('button', { name: en.machineAdd }));
    write(screen.getByLabelText(en.machineName), KEY);
    write(screen.getByLabelText(en.machineHost), 'box.example.com');
    write(screen.getByLabelText(en.machineUser), 'me');
    write(screen.getByLabelText(en.machineFolder), '/home/me');
    await press(user, en.machineSave);
    expect(await screen.findByRole('alert')).toHaveTextContent(en.keyOutToSave);
  });

  it('a rule the person writes, and a Never on a step that holds the key', async () => {
    const { bridge, user } = bridgeOf({ alwaysOffer: { kind: 'command', tool: 'Bash', value: WORDS } });
    const { unmount } = render(<YesRulesSection bridge={bridge} />);
    const form = await screen.findByRole('form', { name: en.askRuleAddTitle });
    write(within(form).getByRole('textbox'), WORDS);
    await user.click(within(form).getByRole('button', { name: en.askRuleAdd }));
    expect(await within(form).findByRole('alert')).toHaveTextContent(en.keyOutToSave);
    unmount();

    const onDeny = vi.fn();
    render(<OfferedApprovalCard bridge={bridge} approvalId="a1" tool="Bash" command={WORDS} risk={null} onApprove={() => undefined} onDeny={onDeny} onAlwaysAllow={() => undefined} />);
    await user.click(await screen.findByRole('button', { name: en.godNever }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.godNeverKey);
    expect(onDeny).not.toHaveBeenCalled();
  });

  it('Undo of a saved prompt from before keys were held back: its words are there to take the key out', async () => {
    const mock = createMockBridge({ bots: SAMPLE_BOTS, threads: SAMPLE_THREADS });
    let removed = false;
    const bridge = {
      ...mock,
      invoke: async (channel: BridgeChannel, payload: unknown) => {
        if (channel === 'prompt.list') return { ok: true, data: { prompts: [{ id: 'p1', name: 'Deploy', text: WORDS }] } };
        if (channel === 'prompt.remove') removed = true;
        return channel === 'prompt.remove' ? { ok: true, data: { prompts: [] } } : mock.invoke(channel, payload as never);
      },
    } as MajarraBridge;
    const user = userEvent.setup();
    render(<SavedPrompts bridge={bridge} draft="" onUse={() => undefined} onClose={() => undefined} />);
    await user.click(await screen.findByRole('button', { name: fillTemplate(en.chatPromptRemove, { name: 'Deploy' }) }));
    await user.click(await screen.findByRole('button', { name: en.chatGoneUndo }));
    expect(removed).toBe(true);
    expect(await screen.findByRole('alert')).toHaveTextContent(en.chatPromptSecret);
    expect(screen.getByRole('textbox', { name: en.chatPromptName })).toHaveValue('Deploy');
    write(screen.getByRole('textbox', { name: en.chatPromptText }), 'Deploy with the key in the vault');
    await press(user, en.chatPromptSave);
    expect(await screen.findByRole('button', { name: /^Deploy/ })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Undo of a Never rule from before keys were held back', async () => {
    const rule = { id: '00000000-0000-4000-8000-0000000000aa', botId: null, scope: { kind: 'command', tool: 'Bash', value: WORDS }, effect: 'never', createdAt: '2026-12-12T00:00:00.000Z' };
    const { bridge, user } = bridgeOf({ allowRules: [rule] });
    render(<NeverRulesSection bridge={bridge} />);
    await user.click(within(await screen.findByRole('listitem')).getByRole('button'));
    await user.click(await screen.findByRole('button', { name: en.godUndo }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.keyOutToSave);
  });

  it('a commit message and a pull request', async () => {
    const { bridge, user, calls } = bridgeOf();
    const threadId = SAMPLE_THREADS[0]?.id ?? '';
    function Panel() {
      const [running] = useState(false);
      const code = useWorktree(bridge, threadId, running);
      return <CodePanel bridge={bridge} threadId={threadId} worktree={code.worktree} onWorktree={code.setWorktree} onClose={() => undefined} />;
    }
    render(<Panel />);
    await user.click(await screen.findByRole('button', { name: en.codeStartPick }));
    const message = await screen.findByRole('textbox', { name: en.codeCommitLabel });
    write(message, WORDS);
    fireEvent.submit(message.closest('form') as HTMLFormElement);
    expect(await screen.findByText(en.codeErrSecret)).toBeInTheDocument();
    write(message, 'Deploy');
    fireEvent.submit(message.closest('form') as HTMLFormElement);
    await waitFor(() => expect(screen.queryByText(en.codeErrSecret)).toBeNull());

    await user.click(await screen.findByRole('button', { name: en.codePrStart }));
    write(screen.getByLabelText(en.codePrTitle), 'Deploy');
    write(screen.getByLabelText(en.codePrBody), WORDS);
    await press(user, en.codePrAsk);
    expect(await screen.findByText(en.codeErrSecret)).toBeInTheDocument();
    expect(calls('worktree.ask')).toHaveLength(1);
  });

  it('a connection and a server on this PC', () => {
    expect([connectErrorKey(HELD), localErrorKey(HELD)]).toEqual(['keyOutToSave', 'keyOutToSave']);
  });
});
