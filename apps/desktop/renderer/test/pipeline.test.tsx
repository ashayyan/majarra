import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BotSummary, BridgeChannel, MajarraBridge } from '../src/bridge';
import { PipelineScreen, firstSteps } from '../src/pipeline/PipelineScreen';
import { pipelineProblems, startPipeline } from '../src/pipeline/api';
import { appCommands } from '../src/palette/appCommands';
import { createMockBridge, SAMPLE_BOTS } from '../src/mockBridge';
import en from '../src/i18n/en.json';

// P12-H4: a pipeline of bots in order, started from its own screen.

function setup(bots: readonly BotSummary[] = SAMPLE_BOTS) {
  const mock = createMockBridge({ bots: [...bots] });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  const onStarted = vi.fn();
  const onClose = vi.fn();
  render(
    <PipelineScreen bridge={bridge} bots={bots} onClose={onClose} onStarted={onStarted} />,
  );
  return { invoke, onStarted, onClose, user: userEvent.setup() };
}

const stepButtons = () => screen.getAllByRole('button', { name: /^Step \d / });
const step = (n: number) => screen.getByRole('button', { name: new RegExp(`^${en.pipeStep.replace('{n}', String(n))} `) });
const picker = (n: number) => within(screen.getByRole('group', { name: en.pipeChoose.replace('{n}', String(n)) }));

const calls = (invoke: ReturnType<typeof vi.fn>, channel: string) => invoke.mock.calls.filter(([c]) => c === channel).map(([, p]) => p);

describe('P12-H4 pipeline screen', () => {
  it('starts with the first bots in order and sends the name, goal and steps', async () => {
    const { invoke, onStarted, user } = setup();
    expect(SAMPLE_BOTS.length).toBeGreaterThanOrEqual(2);
    // The bots stand in a row in the order they work, as a model team's roles do.
    expect(screen.getByRole('heading', { level: 2, name: en.pipeTitle })).toHaveFocus();
    expect(stepButtons().map((b) => b.textContent)).toEqual(SAMPLE_BOTS.slice(0, 3).map((b, i) => `Step ${String(i + 1)} ${b.name}`));
    expect(screen.queryByRole('radio')).toBeNull();
    await user.type(screen.getByRole('textbox', { name: en.pipeName }), 'Weekly post');
    await user.type(screen.getByRole('textbox', { name: en.pipeGoal }), 'Write the weekly post.');
    await user.click(screen.getByRole('button', { name: en.pipeStart }));
    expect(calls(invoke, 'pipeline.start')).toEqual([{ title: 'Weekly post', goal: 'Write the weekly post.', botIds: firstSteps(SAMPLE_BOTS) }]);
    expect(onStarted).toHaveBeenCalledTimes(1);
    expect((onStarted.mock.calls[0]?.[0] as string[]).length).toBe(firstSteps(SAMPLE_BOTS).length);
  });

  it('holds back a goal with a key in it, and sends it as it is when the person says so', async () => {
    const { invoke, onStarted, user } = setup();
    const goal = `Deploy it with ghp_${'aB3dE5fG7h'.repeat(4).slice(0, 36)}`;
    await user.type(screen.getByRole('textbox', { name: en.pipeName }), 'Weekly post');
    await user.type(screen.getByRole('textbox', { name: en.pipeGoal }), goal);
    await user.click(screen.getByRole('button', { name: en.pipeStart }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.godHeldTitle);
    expect(screen.queryByText(en.pipeError)).toBeNull();
    expect(onStarted).not.toHaveBeenCalled();
    // Other words take the question away.
    await user.type(screen.getByRole('textbox', { name: en.pipeGoal }), '.');
    expect(screen.queryByRole('alert')).toBeNull();
    await user.click(screen.getByRole('button', { name: en.pipeStart }));
    await user.click(await screen.findByRole('button', { name: en.godSendAsIs }));
    expect(onStarted).toHaveBeenCalledTimes(1);
    expect(calls(invoke, 'pipeline.start').map((p) => (p as { secretOk?: true }).secretOk)).toEqual([undefined, undefined, true]);
  });

  it('says what is missing before it calls main', async () => {
    const { invoke, user } = setup();
    await user.click(screen.getByRole('button', { name: en.pipeAdd }));
    await user.click(screen.getByRole('button', { name: en.pipeStart }));
    expect(screen.getByText(en.pipeNameBlank)).toBeTruthy();
    expect(screen.getByText(en.pipeGoalBlank)).toBeTruthy();
    expect(screen.getByText(en.pipeStepEmpty)).toBeTruthy();
    expect(calls(invoke, 'pipeline.start')).toEqual([]);
    // One at a time, the focus goes to the first thing to put right.
    expect(screen.getByRole('textbox', { name: en.pipeName })).toHaveFocus();
    expect(screen.getByRole('textbox', { name: en.pipeName })).toHaveAttribute('aria-invalid', 'true');
    await user.keyboard('Weekly');
    await user.click(step(4));
    await user.click(screen.getByRole('button', { name: en.pipeStart }));
    expect(picker(4).getAllByRole('radio')[0]).toHaveFocus();
    expect(picker(4).getAllByRole('radio')[0]).toHaveAttribute('aria-invalid', 'true');
  });

  it('pressing a step opens the bots to pick from, and the pick shows in the row', async () => {
    const { invoke, user } = setup();
    await user.click(step(2));
    expect(step(2)).toHaveAttribute('aria-expanded', 'true');
    expect(picker(2).getByRole('radio', { name: SAMPLE_BOTS[1]?.name ?? '' })).toBeChecked();
    await user.click(picker(2).getByRole('radio', { name: SAMPLE_BOTS[0]?.name ?? '' }));
    expect(step(2)).toHaveTextContent(SAMPLE_BOTS[0]?.name ?? 'none');
    await user.click(step(2));
    expect(screen.queryByRole('radio')).toBeNull();
    await user.type(screen.getByRole('textbox', { name: en.pipeName }), 'W');
    await user.type(screen.getByRole('textbox', { name: en.pipeGoal }), 'G');
    await user.click(screen.getByRole('button', { name: en.pipeStart }));
    expect(calls(invoke, 'pipeline.start')).toMatchObject([{ botIds: [SAMPLE_BOTS[0]?.id, SAMPLE_BOTS[0]?.id, SAMPLE_BOTS[2]?.id] }]);
  });

  it('adds up to 5 steps and removes down to 2', async () => {
    const { user } = setup();
    const add = () => screen.queryByRole('button', { name: en.pipeAdd });
    while (add()) await user.click(add() as HTMLElement);
    expect(stepButtons()).toHaveLength(5);
    // The new step is open, with the focus on its first bot.
    expect(picker(5).getAllByRole('radio')[0]).toHaveFocus();
    for (let n = 5; n > 2; n--) {
      if (step(n).getAttribute('aria-expanded') !== 'true') await user.click(step(n));
      await user.click(screen.getByRole('button', { name: en.pipeRemove.replace('{n}', String(n)) }));
      expect(step(n - 1)).toHaveFocus();
    }
    expect(stepButtons()).toHaveLength(2);
    await user.click(step(2));
    expect(screen.queryByRole('button', { name: en.pipeRemove.replace('{n}', '2') })).toBeNull();
  });

  it('asks for a second bot when there is only one', () => {
    setup(SAMPLE_BOTS.slice(0, 1));
    expect(screen.getByText(en.pipeNeedBots)).toBeTruthy();
    expect(screen.queryByRole('button', { name: en.pipeStart })).toBeNull();
  });

  it('closes on Esc', async () => {
    const { onClose, user } = setup();
    await user.click(screen.getByRole('textbox', { name: en.pipeName }));
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });
});

describe('P12-H4 pipeline calls', () => {
  it('checks the draft and the answer', async () => {
    expect(pipelineProblems({ title: 'a\u0007', goal: ' ', steps: ['x'] })).toEqual(['nameBlank', 'goalBlank', 'stepEmpty']);
    const odd = { channels: ['pipeline.start'], invoke: vi.fn(async () => ({ ok: true, data: { threadIds: ['nope', 'x'] } })) } as unknown as MajarraBridge;
    expect(await startPipeline(odd, { title: 't', goal: 'g', steps: ['a', 'b'] })).toEqual({ ok: false, code: 'BAD_RESPONSE' });
    const gone = { channels: ['pipeline.start'], invoke: vi.fn(async () => ({ ok: false, error: { code: 'NOT_FOUND' } })) } as unknown as MajarraBridge;
    expect(await startPipeline(gone, { title: 't', goal: 'g', steps: ['a', 'b'] })).toEqual({ ok: false, code: 'NOT_FOUND' });
    const none = { channels: [], invoke: vi.fn() } as unknown as MajarraBridge;
    expect(await startPipeline(none, { title: 't', goal: 'g', steps: ['a', 'b'] })).toEqual({ ok: false, code: 'NOT_IMPLEMENTED' });
  });

  it('is found in the palette', () => {
    const base = { threads: [], canChat: true, newChat: vi.fn(), focusComposer: vi.fn(), openThread: vi.fn(), stopAll: vi.fn() };
    expect(appCommands(base).some((c) => c.id === 'new-pipeline')).toBe(false);
    const cmd = appCommands({ ...base, openPipeline: vi.fn() }).find((c) => c.id === 'new-pipeline');
    expect(cmd?.label).toBe(en.cmdPipeline);
    expect(cmd?.alt).toContain(en.cmdPipelineAlt);
  });
});
