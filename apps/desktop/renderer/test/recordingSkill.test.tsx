import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '../src/i18n';
import { SkillsSection } from '../src/skills/SkillsSection';
import { RecordingBar } from '../src/skills/RecordingBar';
import { recordedDraft, setRecordedDraft } from '../src/skills/recorded-draft';
import { createMockBridge, type MockBridgeOptions } from '../src/mockBridge';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';

function makeBridge(options: MockBridgeOptions = {}) {
  const mock = createMockBridge(options);
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  return { bridge, invoke };
}

const calls = (invoke: ReturnType<typeof makeBridge>['invoke'], channel: string) => invoke.mock.calls.filter(([c]) => c === channel);

beforeEach(() => setRecordedDraft(null));

describe('P12-S2 a recording becomes a draft skill that is tried before it is saved', () => {
  it('starts recording from the skills section and hands the screen back to the person', async () => {
    const { bridge, invoke } = makeBridge();
    const onRecord = vi.fn<() => void>();
    const user = userEvent.setup();
    render(
      <I18nProvider locale="en">
        <SkillsSection bridge={bridge} botId="bot-1" onRecord={onRecord} onTry={vi.fn<(d: string) => void>()} />
      </I18nProvider>,
    );
    await screen.findByText(/No skills yet/);
    await user.click(screen.getByRole('button', { name: 'Record steps' }));
    expect(calls(invoke, 'recording.start')).toHaveLength(1);
    expect(onRecord).toHaveBeenCalledTimes(1);
    expect(recordedDraft()).toEqual({ phase: 'recording', botId: 'bot-1' });
  });

  it('has no Record button without a way to try the draft', async () => {
    const { bridge } = makeBridge();
    render(
      <I18nProvider locale="en">
        <SkillsSection bridge={bridge} botId={null} onRecord={vi.fn<() => void>()} />
      </I18nProvider>,
    );
    await screen.findByText(/No skills yet/);
    expect(screen.queryByRole('button', { name: 'Record steps' })).not.toBeInTheDocument();
  });

  it('stops, drafts, keeps Save shut until the person tries it, then saves it', async () => {
    const { bridge, invoke } = makeBridge();
    await bridge.invoke('recording.start', {});
    setRecordedDraft({ phase: 'recording', botId: 'bot-1' });
    const onDraft = vi.fn<() => void>();
    const user = userEvent.setup();
    const bar = render(
      <I18nProvider locale="en">
        <RecordingBar bridge={bridge} onDraft={onDraft} />
      </I18nProvider>,
    );
    expect(screen.getByRole('status')).toHaveTextContent(/never kept/);
    await user.click(screen.getByRole('button', { name: 'Stop and draft' }));
    expect(onDraft).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    bar.unmount();

    const onTry = vi.fn<(draft: string) => void>();
    render(
      <I18nProvider locale="en">
        <SkillsSection bridge={bridge} botId="bot-1" onRecord={vi.fn<() => void>()} onTry={onTry} />
      </I18nProvider>,
    );
    expect(screen.getByLabelText(/^Name/)).toHaveValue('reorder-coffee-beans');
    expect(screen.getByText('Steps that ask you to type a password, card number or code yourself: 1.')).toBeInTheDocument();
    expect(screen.getByText('Try it once in a chat before you save it.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save skill' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Try it in a chat' }));
    expect(onTry).toHaveBeenCalledTimes(1);
    const text = onTry.mock.calls[0]?.[0] ?? '';
    expect(text).toMatch(/^Follow these recorded steps once/);
    expect(text).toContain("Don't send, pay, book or sign in without asking me.");
    expect(text).toContain('2. Ask me to type my password into "Password" myself. Never type it.');
    expect(calls(invoke, 'skills.save')).toHaveLength(0);
    expect(screen.queryByText('Try it once in a chat before you save it.')).not.toBeInTheDocument();
    // No routine button without a way to open the routine editor.
    expect(screen.queryByRole('button', { name: 'Save as a routine' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save skill' }));
    expect(await screen.findByText('Saved the skill reorder-coffee-beans.')).toBeInTheDocument();
    expect(calls(invoke, 'skills.save')).toHaveLength(1);
    expect(recordedDraft()).toBeNull();
  });

  it('P12-S7: offers a tried recording as a routine, with its steps and bot', async () => {
    const { bridge, invoke } = makeBridge();
    setRecordedDraft({ phase: 'draft', botId: 'bot-1', name: 'x-steps', description: 'X', body: '1. Open it.', secret: 0, tried: false });
    const onRoutine = vi.fn<(start: { name: string; prompt: string; botId: string | null }) => void>();
    const user = userEvent.setup();
    render(
      <I18nProvider locale="en">
        <SkillsSection bridge={bridge} botId="bot-1" onRecord={vi.fn<() => void>()} onTry={vi.fn<(d: string) => void>()} onRoutine={onRoutine} />
      </I18nProvider>,
    );
    expect(screen.queryByRole('button', { name: 'Save as a routine' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try it in a chat' }));
    await user.click(screen.getByRole('button', { name: 'Save as a routine' }));
    expect(onRoutine).toHaveBeenCalledWith({
      name: 'x-steps',
      prompt: "Follow these steps I recorded. If a page looks different, stop and ask me. Don't send, pay, book or sign in without asking me.\n\n1. Open it.",
      botId: 'bot-1',
    });
    expect(calls(invoke, 'skills.save')).toHaveLength(0);
    expect(recordedDraft()).toMatchObject({ phase: 'draft', tried: true });
  });

  it('says so when nothing was recorded, and Close clears the bar', async () => {
    const { bridge } = makeBridge({ recordedDraft: null });
    await bridge.invoke('recording.start', {});
    setRecordedDraft({ phase: 'recording', botId: null });
    const onDraft = vi.fn<() => void>();
    const user = userEvent.setup();
    render(
      <I18nProvider locale="en">
        <RecordingBar bridge={bridge} onDraft={onDraft} />
      </I18nProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Stop and draft' }));
    expect(screen.getByRole('status')).toHaveTextContent('Nothing was recorded.');
    expect(onDraft).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(recordedDraft()).toBeNull();
  });

  it('drops the draft on Cancel, and a draft for another bot stays out of this tab', async () => {
    const { bridge } = makeBridge();
    setRecordedDraft({ phase: 'draft', botId: 'bot-2', name: 'x-steps', description: 'X', body: '1. Open it.', secret: 0, tried: false });
    const user = userEvent.setup();
    const first = render(
      <I18nProvider locale="en">
        <SkillsSection bridge={bridge} botId="bot-1" onRecord={vi.fn<() => void>()} onTry={vi.fn<(d: string) => void>()} />
      </I18nProvider>,
    );
    await screen.findByText(/No skills yet/);
    first.unmount();
    render(
      <I18nProvider locale="en">
        <SkillsSection bridge={bridge} botId="bot-2" onRecord={vi.fn<() => void>()} onTry={vi.fn<(d: string) => void>()} />
      </I18nProvider>,
    );
    expect(screen.getByLabelText(/^Name/)).toHaveValue('x-steps');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(recordedDraft()).toBeNull();
  });
});
