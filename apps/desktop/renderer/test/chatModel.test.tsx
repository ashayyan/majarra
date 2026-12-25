import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatView } from '../src/chat/ChatView';
import { AS_SET, choiceWords, keepModel, keptModels, levelsOf, modelOptions, type ModelChoice } from '../src/chat/modelChoice';
import { ModelPick } from '../src/chat/ModelPick';
import { BOT_ENGINE_CHOICES, type BotEngineChoice, type MajarraBridge, type ThreadSummary } from '../src/bridge';
import { engineName } from '../src/bots/engineNames';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';
import { readEngineFacts, type EngineFacts } from '../src/teams/engineFacts';
import en from '../src/i18n/en.json';

vi.mock('../src/teams/engineFacts', async (load) => ({ ...(await load<object>()), readEngineFacts: vi.fn() }));

const THREAD = SAMPLE_THREADS[0] as ThreadSummary;
const CODEX = engineName('codex');

const withReady = (...engines: BotEngineChoice[]) =>
  Object.fromEntries(BOT_ENGINE_CHOICES.map((e) => [e, { state: engines.includes(e) ? 'ready' : 'notFound', allowed: true, alone: true }])) as unknown as EngineFacts;

beforeEach(() => {
  localStorage.clear();
  vi.mocked(readEngineFacts).mockResolvedValue(withReady('claude', 'codex'));
});

/** The bridge, with one channel answered by `answer`. */
function refusing(mock: MockBridge, channel: string, code: string): MajarraBridge {
  const invoke = (asked: Parameters<MajarraBridge['invoke']>[0], payload: never) =>
    asked === channel ? Promise.resolve({ ok: false, error: { code, message: '' } }) : mock.invoke(asked, payload);
  return { ...mock, invoke: invoke as MajarraBridge['invoke'] };
}

const modelChip = () => screen.getByRole('button', { name: new RegExp(`^${en.chatModelLabel}: `) });
const option = (name: string) => screen.getByRole('menuitemradio', { name });
const stored = async (bridge: MajarraBridge, id: string) => ((await bridge.invoke('thread.get', { threadId: id })) as { data: Record<string, unknown> }).data;

async function open(bridge: MajarraBridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' })) {
  render(<ChatView bridge={bridge} threadId={THREAD.id} />);
  await waitFor(() => expect(modelChip()).toHaveAccessibleName(`${en.chatModelLabel}: ${en.chatModelDefault}`));
  const user = userEvent.setup();
  await user.click(modelChip());
  return { bridge, user };
}

describe('one picker for the engine, its model and how long it thinks', () => {
  it('offers the engines that are ready, and a pick changes the chat', async () => {
    const { bridge, user } = await open();
    await user.click(await screen.findByRole('menuitemradio', { name: CODEX }));
    await waitFor(() => expect(modelChip()).toHaveAccessibleName(`${en.chatModelLabel}: ${CODEX}`));
    expect(await stored(bridge, THREAD.id)).toMatchObject({ engine: 'codex' });
    expect(screen.getByText(en.chatModelChanged.replace('{model}', CODEX))).toBeInTheDocument();
  });

  it('sets the thinking level, and shows none where the engine has none', async () => {
    const { bridge, user } = await open();
    await user.click(option(en.teamEffortHigh));
    await waitFor(() => expect(modelChip()).toHaveAccessibleName(`${en.chatModelLabel}: ${en.chatModelDefault}, ${en.teamEffortHigh}`));
    expect(await stored(bridge, THREAD.id)).toMatchObject({ effort: 'high' });
    expect(levelsOf({ engine: 'cursor', model: '', effort: null }, false)).toEqual([]);
    expect(levelsOf(AS_SET, true)).toEqual([]);
  });

  it('a refused model keeps the old one and says why', async () => {
    const { user } = await open(refusing(createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' }), 'thread.setModel', 'ENGINE_NOT_CONNECTED'));
    await user.click(await screen.findByRole('menuitemradio', { name: CODEX }));
    expect(await screen.findByText(en.chatModelNotConnected.replace('{engine}', CODEX).replace('{model}', en.chatModelDefault))).toBeInTheDocument();
    expect(modelChip()).toHaveAccessibleName(`${en.chatModelLabel}: ${en.chatModelDefault}`);
  });

  it('a new chat gets its engine before its first message goes', async () => {
    const mock = createMockBridge({ reply: 'manual' });
    const asked: string[] = [];
    const invoke = (channel: Parameters<MajarraBridge['invoke']>[0], payload: never) => {
      asked.push(channel);
      return mock.invoke(channel, payload);
    };
    const onThreadCreated = vi.fn();
    render(<ChatView bridge={{ ...mock, invoke: invoke as MajarraBridge['invoke'] }} threadId={null} onThreadCreated={onThreadCreated} />);
    const user = userEvent.setup();
    await user.click(modelChip());
    await user.click(await screen.findByRole('menuitemradio', { name: CODEX }));
    await user.type(screen.getByRole('textbox', { name: en.chatPromptLabel }), 'hello{Enter}');
    await waitFor(() => expect(asked).toContain('thread.send'));
    expect(asked.indexOf('thread.setModel')).toBeLessThan(asked.indexOf('thread.send'));
    expect(await stored(mock, onThreadCreated.mock.calls[0]?.[0] as string)).toMatchObject({ engine: 'codex' });
  });

  it('a new chat whose engine is refused sends nothing: the words come back and it says why', async () => {
    const mock = createMockBridge({ reply: 'manual' });
    render(<ChatView bridge={refusing(mock, 'thread.setModel', 'ENGINE_NOT_CONNECTED')} threadId={null} />);
    const user = userEvent.setup();
    await user.click(modelChip());
    await user.click(await screen.findByRole('menuitemradio', { name: CODEX }));
    const box = screen.getByRole('textbox', { name: en.chatPromptLabel });
    await user.type(box, 'hello{Enter}');
    expect(await screen.findByText(en.chatModelNotConnected.replace('{engine}', CODEX).replace('{model}', en.chatModelDefault))).toBeInTheDocument();
    expect(box).toHaveValue('hello');
    expect(mock.sent).toEqual([]);
    // The chat it was for is not left empty in the list, and the next try runs on what the words name.
    await waitFor(async () => expect(((await mock.invoke('thread.list', {} as never)) as { data: unknown[] }).data).toEqual([]));
    expect(modelChip()).not.toHaveAccessibleName(new RegExp(CODEX));
    await user.click(box);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(mock.sent).toHaveLength(1));
  });

  it('keeps a model on top, and lets go of it', async () => {
    const { user } = await open();
    await user.click(option(en.chatModelOpus));
    await waitFor(() => expect(modelChip()).toHaveAccessibleName(`${en.chatModelLabel}: ${en.chatModelOpus}`));
    await user.click(modelChip());
    const keep = screen.getByRole('menuitemcheckbox', { name: en.chatModelKeep.replace('{model}', en.chatModelOpus) });
    await user.click(keep);
    expect(screen.getAllByRole('menuitemradio')[0]).toHaveTextContent(en.chatModelOpus);
    expect(screen.getByText(en.chatModelKept)).toBeInTheDocument();
    await user.click(keep);
    expect(screen.queryByText(en.chatModelKept)).toBeNull();
  });

  it('takes a model by its exact name, and Escape goes back to the menu first', async () => {
    const { bridge, user } = await open();
    await user.click(screen.getByRole('menuitem', { name: en.chatModelType }));
    const field = screen.getByRole('textbox', { name: en.chatModelName });
    expect(field).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('menu')).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: en.chatModelType }));
    await user.type(screen.getByRole('textbox', { name: en.chatModelName }), 'claude opus');
    expect(screen.getByRole('button', { name: en.chatModelUse })).toBeDisabled();
    await user.clear(screen.getByRole('textbox', { name: en.chatModelName }));
    await user.type(screen.getByRole('textbox', { name: en.chatModelName }), 'claude-opus-4-5{Enter}');
    await waitFor(() => expect(modelChip()).toHaveAccessibleName(`${en.chatModelLabel}: claude-opus-4-5`));
    expect(await stored(bridge, THREAD.id)).toMatchObject({ model: 'claude-opus-4-5' });
  });

  it('/effort sets the level by name, and says which there are', async () => {
    const { user } = await open();
    await user.keyboard('{Escape}');
    const box = screen.getByRole('textbox', { name: en.chatPromptLabel });
    await user.type(box, '/effort loud{Enter}');
    expect(document.querySelector('.chat-slash-note')).toHaveTextContent(en.teamEffortMax);
    await user.clear(box);
    await user.type(box, '/effort max{Enter}');
    await waitFor(() => expect(modelChip()).toHaveAccessibleName(`${en.chatModelLabel}: ${en.chatModelDefault}, ${en.teamEffortMax}`));
  });
});

describe('what the picker offers', () => {
  const claude = (model: string): ModelChoice => ({ engine: 'claude', model, effort: null });
  it('puts each model once, under one heading, with what the chat runs on always there', () => {
    const now: ModelChoice = { engine: 'grok', model: 'grok-9', effort: null };
    const options = modelOptions({ now, kept: [claude('opus')], ready: ['claude', 'codex'], forBot: true });
    expect(options.map((o) => o.label)).toEqual([en.chatModelBot, en.chatModelOpus, en.chatModelDefault, en.chatModelSonnet, en.chatModelHaiku, CODEX, `${engineName('grok')}, grok-9`]);
    const groups = options.map((o) => o.group);
    expect(groups.filter((g, i) => g !== groups[i - 1])).toEqual([...new Set(groups)]);
  });

  it('says the engine only where it is not Claude Code', () => {
    expect(choiceWords(claude('opus'), true)).toBe(en.chatModelOpus);
    expect(choiceWords({ engine: 'codex', model: 'gpt-9', effort: 'low' }, false)).toBe(`${CODEX}, gpt-9, ${en.teamEffortLow}`);
  });

  it('reads a broken list of kept models as none', () => {
    localStorage.setItem('majarra.chat.models', '{"a":');
    expect(keptModels.get()).toEqual([]);
    localStorage.setItem('majarra.chat.models', '[{"engine":"nobody","model":"x"},null,{"engine":"codex","model":"ok"}]');
    expect(keptModels.get()).toEqual([{ engine: 'codex', model: 'ok', effort: null }]);
    keepModel({ engine: 'codex', model: 'ok', effort: 'high' }, false);
    expect(keptModels.get()).toEqual([]);
  });
});

describe('a key in the place of a model name', () => {
  const KEY = ['gh', 'p_'].join('') + 'a1B2'.repeat(9);
  it('is not kept on top, where it would stand on the disk', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge({ bots: SAMPLE_BOTS });
    const pick = (model: string) => <ModelPick bridge={bridge} botId={null} choice={{ engine: 'codex', model, effort: null }} onPick={() => undefined} />;
    const view = render(pick(KEY));
    await user.click(modelChip());
    await user.click(screen.getByRole('menuitemcheckbox'));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(JSON.stringify({ ...localStorage })).not.toContain(KEY);
    view.rerender(pick('gpt-5'));
    await user.click(screen.getByRole('menuitemcheckbox'));
    await waitFor(() => expect(JSON.stringify({ ...localStorage })).toContain('gpt-5'));
  });
});
