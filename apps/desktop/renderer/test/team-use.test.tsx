import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import { ChatView } from '../src/chat/ChatView';
import { ENGINE_NAME } from '../src/bots/engineNames';
import { GodModeScreen } from '../src/godmode/GodModeScreen';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS, type MockBridgeOptions } from '../src/mockBridge';
import { SAMPLE_TEAM } from '../src/mock/orchestra';
import en from '../src/i18n/en.json';

// A team at use: turned on in a chat or a goal, and checked before God mode starts.

const THREAD = SAMPLE_THREADS[1]?.id ?? '';
const fill = (key: keyof typeof en, values: Record<string, string>) => Object.entries(values).reduce((s, [k, v]) => s.replace(`{${k}}`, v), en[key]);

type Bend = Partial<Record<BridgeChannel, (payload: never) => unknown>>;
function bridgeOf(options: MockBridgeOptions = {}, bend: Bend = {}) {
  const mock = createMockBridge({ threads: SAMPLE_THREADS, bots: SAMPLE_BOTS, messages: { [THREAD]: [{ role: 'user', text: 'Hi' }] }, reply: 'manual', ...options });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => {
    const bent = bend[channel]?.(payload as never);
    return bent === undefined ? mock.invoke(channel, payload as never) : Promise.resolve(bent);
  });
  const calls = (channel: BridgeChannel) => invoke.mock.calls.filter(([c]) => c === channel).map(([, p]) => p);
  return { mock, bridge: { ...mock, invoke: invoke as unknown as MajarraBridge['invoke'] }, calls };
}
async function openChat(options?: MockBridgeOptions, bend?: Bend, threadId: string | null = THREAD) {
  const made = bridgeOf(options, bend);
  render(<ChatView bridge={made.bridge} threadId={threadId} />);
  if (threadId !== null) await screen.findByRole('list', { name: en.chatMessages });
  return { ...made, user: userEvent.setup() };
}
type User = ReturnType<typeof userEvent.setup>;
const box = () => screen.getByRole('textbox', { name: en.msgFromYou });
const chip = (name = SAMPLE_TEAM.name) => screen.findByRole('button', { name: fill('teamChip', { name }) });
async function openPicker(user: User) {
  await user.click(screen.getByRole('button', { name: en.chatPlusMenu }));
  await user.click(await screen.findByRole('menuitem', { name: en.teamUse }));
  return within(await screen.findByRole('dialog', { name: en.teamUse }));
}

describe('a team in a chat', () => {
  it('turning a team on keeps the draft and the attachments', async () => {
    const { user, calls } = await openChat({ attachPick: { files: [{ id: '11111111-1111-4111-8111-111111111111', name: 'plan.md' }], refused: [] } });
    await user.click(screen.getByRole('button', { name: en.chatPlusMenu }));
    await user.click(await screen.findByRole('menuitem', { name: en.chatAttachFiles }));
    await user.type(box(), 'Half a thought');
    const picker = await openPicker(user);
    await user.click(await picker.findByRole('button', { name: SAMPLE_TEAM.name }));
    expect(await chip()).toBeInTheDocument();
    expect(calls('thread.setTeam')).toEqual([{ threadId: THREAD, teamId: SAMPLE_TEAM.id }]);
    expect(box()).toHaveValue('Half a thought');
    expect(box()).toHaveFocus();
    expect(within(screen.getByRole('list', { name: en.chatAttachedLabel })).getByText('plan.md')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: en.teamUse })).not.toBeInTheDocument();
    // The goal toggle works beside it.
    expect(screen.getByRole('button', { name: en.agentsGoalMode })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: en.teamOff }));
    await waitFor(() => expect(screen.queryByRole('button', { name: en.teamOff })).not.toBeInTheDocument());
    expect(calls('thread.setTeam').at(-1)).toEqual({ threadId: THREAD, teamId: null });
    expect(box()).toHaveValue('Half a thought');
    expect(box()).toHaveFocus();
  });

  it('has the model set in the team: the chip opens the team, and no engine is offered', async () => {
    const threads = SAMPLE_THREADS.map((x) => (x.id === THREAD ? { ...x, teamId: SAMPLE_TEAM.id } : x));
    const { user, calls } = await openChat({ threads });
    await chip();
    const model = screen.getByRole('button', { name: `${en.chatModelLabel}: ${en.chatModelInTeam}` });
    expect(screen.queryAllByRole('button', { name: new RegExp(`^${en.chatModelLabel}: `) })).toEqual([model]);
    await user.click(model);
    expect(await screen.findByRole('dialog', { name: en.teamUse })).toBeInTheDocument();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    // Nor from the keyboard: /model says why, and changes nothing.
    await user.type(box(), '/model opus{Enter}');
    expect(screen.getByText(en.chatModelTeam)).toBeInTheDocument();
    expect(screen.queryByTestId('model-slash')).not.toBeInTheDocument();
    expect(calls('thread.setModel')).toEqual([]);
    await user.click(screen.getByRole('button', { name: en.teamOff }));
    expect(await screen.findByRole('button', { name: `${en.chatModelLabel}: ${en.chatModelDefault}` })).toBeInTheDocument();
  });

  it('a working chat says why it cannot switch', async () => {
    const busy = { 'thread.setTeam': () => ({ ok: false, error: { code: 'BUSY', message: 'x' } }) };
    const { user } = await openChat({}, busy);
    const picker = await openPicker(user);
    await user.click(await picker.findByRole('button', { name: SAMPLE_TEAM.name }));
    expect(await picker.findByRole('alert')).toHaveTextContent(en.teamUseBusy);
    expect(screen.queryByRole('button', { name: en.teamOff })).not.toBeInTheDocument();
  });

  it('a team that cannot be turned off now stays on, and says why', async () => {
    const threads = SAMPLE_THREADS.map((x) => (x.id === THREAD ? { ...x, teamId: SAMPLE_TEAM.id } : x));
    const { user } = await openChat({ threads }, { 'thread.setTeam': () => ({ ok: false, error: { code: 'BUSY', message: 'x' } }) });
    await chip();
    await user.click(screen.getByRole('button', { name: en.teamOff }));
    const picker = within(await screen.findByRole('dialog', { name: en.teamUse }));
    expect(picker.getByRole('alert')).toHaveTextContent(en.teamUseBusy);
    expect(await chip()).toBeInTheDocument();
    expect(await picker.findByRole('button', { name: SAMPLE_TEAM.name, pressed: true })).toBeInTheDocument();
  });

  it('a team picked in a new chat goes with its first message', async () => {
    const { user, calls, mock } = await openChat({}, {}, null);
    const picker = await openPicker(user);
    await user.click(await picker.findByRole('button', { name: SAMPLE_TEAM.name }));
    await chip();
    expect(calls('thread.setTeam')).toEqual([]);
    await user.type(box(), 'Build it{Enter}');
    await waitFor(() => expect(mock.sent).toHaveLength(1));
    expect(calls('thread.setTeam')).toEqual([{ threadId: mock.sent[0]?.threadId, teamId: SAMPLE_TEAM.id }]);
    expect(await chip()).toBeInTheDocument();
  });

  it('a ready-made team is kept as the person\'s and is on in one press', async () => {
    const { user, calls } = await openChat();
    const picker = await openPicker(user);
    await user.click(await picker.findByRole('button', { name: en.teamPresetBuild }));
    expect(await chip(en.teamPresetBuild)).toBeInTheDocument();
    expect(calls('team.save')).toHaveLength(1);
    // From now on it is one of theirs, and is not offered a second time.
    const again = await openPicker(user);
    expect(await again.findByRole('button', { name: en.teamPresetBuild, pressed: true })).toBeInTheDocument();
    expect(again.getAllByRole('button', { name: en.teamPresetBuild })).toHaveLength(1);
  });

  it('says when the teams cannot be read, and reads them again', async () => {
    let fail = true;
    const { user } = await openChat({}, { 'team.list': () => (fail ? { ok: false, error: { code: 'X', message: 'x' } } : undefined) });
    const picker = await openPicker(user);
    expect(await picker.findByText(en.teamErrorList)).toBeInTheDocument();
    fail = false;
    await user.click(picker.getByRole('button', { name: en.retry }));
    expect(await picker.findByRole('button', { name: SAMPLE_TEAM.name })).toBeInTheDocument();
  });
});

describe('a team in God mode', () => {
  const codex = { engine: 'codex', model: null };
  /** The sample team with its page builder on Codex, which may only run while the person is there. */
  const teamWith = (backups: unknown[]) => ({ ...SAMPLE_TEAM, roles: SAMPLE_TEAM.roles.map((r) => (r.id === 'page' ? { ...r, ...codex, backups } : r)) });
  const threads = SAMPLE_THREADS.map((x) => (x.id === THREAD ? { ...x, teamId: SAMPLE_TEAM.id } : x));
  const why = fill('teamSaysAlone', { engine: ENGINE_NAME.codex });

  async function openSheet(backups: unknown[]) {
    const made = bridgeOf({ threads });
    const { id, name, botId, style, quick, asks, roles } = teamWith(backups);
    await made.mock.invoke('team.save', { id, name, botId, style, quick, asks, roles } as never);
    render(<GodModeScreen bridge={made.bridge} threadId={THREAD} botId={null} onClose={() => undefined} />);
    const user = userEvent.setup();
    await screen.findByRole('radio', { name: en.machineThisPc, checked: true });
    await user.type(screen.getByRole('textbox', { name: fill('godPhraseLabel', { phrase: en.godPhrase }) }), en.godPhrase);
    return { ...made, user };
  }
  const start = () => screen.getByRole('button', { name: en.godOn });
  const away = () => within(screen.getByRole('region', { name: fill('teamAwayTitle', { name: SAMPLE_TEAM.name }) }));

  it('the God mode sheet cannot start with a refused role', async () => {
    const { user, calls } = await openSheet([]);
    await waitFor(() => expect(start()).toBeEnabled());
    await user.click(screen.getByRole('radio', { name: en.godWindow720 }));
    await screen.findByText(fill('teamAwayStuck', { role: 'Page builder', why }));
    expect(start()).toBeDisabled();

    await user.click(away().getByRole('button', { name: fill('teamAwayAdd', { engine: ENGINE_NAME.claude }) }));
    expect(await screen.findByText(fill('teamAwayBackup', { role: 'Page builder', backup: ENGINE_NAME.claude, why }))).toBeInTheDocument();
    await waitFor(() => expect(start()).toBeEnabled());
    expect(calls('team.save')).toHaveLength(1);
  });

  it('says which backup works while the person is away, and nothing while they are there', async () => {
    const { user } = await openSheet([{ engine: 'claude', model: 'opus' }]);
    await waitFor(() => expect(start()).toBeEnabled());
    expect(screen.queryByText(new RegExp(why))).not.toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: en.godWindow720 }));
    expect(await screen.findByText(fill('teamAwayBackup', { role: 'Page builder', backup: `${ENGINE_NAME.claude}, Opus`, why }))).toBeInTheDocument();
    await waitFor(() => expect(start()).toBeEnabled());
  });
});
