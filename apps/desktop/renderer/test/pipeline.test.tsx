import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BotSummary, BridgeChannel, MajarraBridge } from '../src/bridge';
import { I18nProvider, type Locale } from '../src/i18n';
import { PipelineScreen, firstSteps } from '../src/pipeline/PipelineScreen';
import { pipelineProblems, startPipeline } from '../src/pipeline/api';
import { appCommands } from '../src/palette/appCommands';
import { createMockBridge, SAMPLE_BOTS } from '../src/mockBridge';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';

// P12-H4: a pipeline of bots in order, started from its own screen.

function setup(locale: Locale = 'en', bots: readonly BotSummary[] = SAMPLE_BOTS) {
  const mock = createMockBridge({ bots: [...bots] });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  const onStarted = vi.fn();
  const onClose = vi.fn();
  render(
    <I18nProvider locale={locale}>
      <PipelineScreen bridge={bridge} bots={bots} onClose={onClose} onStarted={onStarted} />
    </I18nProvider>,
  );
  return { invoke, onStarted, onClose, user: userEvent.setup() };
}

const calls = (invoke: ReturnType<typeof vi.fn>, channel: string) => invoke.mock.calls.filter(([c]) => c === channel).map(([, p]) => p);

describe('P12-H4 pipeline screen', () => {
  it('starts with the first bots in order and sends the name, goal and steps', async () => {
    const { invoke, onStarted, user } = setup();
    expect(SAMPLE_BOTS.length).toBeGreaterThanOrEqual(2);
    const steps = screen.getAllByRole('combobox');
    expect(steps).toHaveLength(Math.min(3, SAMPLE_BOTS.length));
    await user.type(screen.getByRole('textbox', { name: en.pipeName }), 'Weekly post');
    await user.type(screen.getByRole('textbox', { name: en.pipeGoal }), 'Write the weekly post.');
    await user.click(screen.getByRole('button', { name: en.pipeStart }));
    expect(calls(invoke, 'pipeline.start')).toEqual([{ title: 'Weekly post', goal: 'Write the weekly post.', botIds: firstSteps(SAMPLE_BOTS) }]);
    expect(onStarted).toHaveBeenCalledTimes(1);
    expect((onStarted.mock.calls[0]?.[0] as string[]).length).toBe(firstSteps(SAMPLE_BOTS).length);
  });

  it('says what is missing before it calls main', async () => {
    const { invoke, user } = setup();
    await user.click(screen.getByRole('button', { name: en.pipeAdd }));
    await user.click(screen.getByRole('button', { name: en.pipeStart }));
    expect(screen.getByText(en.pipeNameBlank)).toBeTruthy();
    expect(screen.getByText(en.pipeGoalBlank)).toBeTruthy();
    expect(screen.getByText(en.pipeStepEmpty)).toBeTruthy();
    expect(calls(invoke, 'pipeline.start')).toEqual([]);
  });

  it('adds up to 5 steps and removes down to 2', async () => {
    const { user } = setup();
    const add = () => screen.queryByRole('button', { name: en.pipeAdd });
    while (add()) await user.click(add() as HTMLElement);
    expect(screen.getAllByRole('combobox')).toHaveLength(5);
    for (let n = 5; n > 2; n--) await user.click(screen.getByRole('button', { name: en.pipeRemove.replace('{n}', String(n)) }));
    expect(screen.getAllByRole('combobox')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: en.pipeRemove.replace('{n}', '2') })).toBeNull();
  });

  it('asks for a second bot when there is only one, in Arabic too', () => {
    setup('ar', SAMPLE_BOTS.slice(0, 1));
    expect(screen.getByText(ar.pipeNeedBots)).toBeTruthy();
    expect(screen.queryByRole('button', { name: ar.pipeStart })).toBeNull();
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

  it('is found in the palette in either language', () => {
    const base = { locale: 'en' as const, theme: 'dark' as const, threads: [], canChat: true, newChat: vi.fn(), focusComposer: vi.fn(), openThread: vi.fn(), toggleTheme: vi.fn(), setLocale: vi.fn(), stopAll: vi.fn() };
    expect(appCommands(base).some((c) => c.id === 'new-pipeline')).toBe(false);
    const cmd = appCommands({ ...base, openPipeline: vi.fn() }).find((c) => c.id === 'new-pipeline');
    expect(cmd?.label).toBe(en.cmdPipeline);
    expect(cmd?.alt).toContain(ar.cmdPipeline);
  });
});
