import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_ROOMS, type MockBridgeOptions } from '../src/mockBridge';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import { roleLine } from '../src/onboarding/roleLine';
import en from '../src/i18n/en.json';

// First-run welcome in the shell, against the typed mock bridge (main's strict rules).

const FRESH = { done: false, step: 'meet' } as const;

async function renderApp(options: MockBridgeOptions = {}) {
  const mock = createMockBridge({ onboarding: FRESH, ...options });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { ...mock, invoke: invoke as MajarraBridge['invoke'] };
  const user = userEvent.setup();
  render(
    <App bridge={bridge} />,
  );
  return { user, mock, invoke };
}

const welcome = (name = en.onbLabel) => screen.findByRole('dialog', { name });

describe('P5-F2 onboarding: shown once, resumable, skippable', () => {
  it('opens on a fresh profile at step 1 with the heading focused, and the progress', async () => {
    await renderApp();
    const dialog = await welcome();
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    const heading = within(dialog).getByRole('heading', { level: 2, name: en.onbMeetTitle });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(within(dialog).getByText('Step 1 of 4')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: en.onbSkip })).toBeInTheDocument();
  });

  it('is not shown once done, nor when main has no answer', async () => {
    await renderApp({ onboarding: { done: true, step: 'message' } });
    await screen.findByRole('navigation', { name: en.sideNav });
    expect(screen.queryByRole('dialog')).toBeNull();
    await renderApp({ fail: { 'settings.getOnboarding': 'NOT_IMPLEMENTED' } });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('walks the four steps, saves each, announces progress and moves focus to each heading', async () => {
    const { user, mock } = await renderApp();
    const dialog = await welcome();
    await user.click(within(dialog).getByRole('button', { name: en.onbStart }));
    const engine = within(dialog).getByRole('heading', { level: 2, name: en.onbEngineTitle });
    expect(engine).toHaveFocus();
    expect(within(dialog).getByText('Step 2 of 4')).toHaveAttribute('aria-live', 'polite');
    await waitFor(() => expect(mock.onboarding()).toEqual({ done: false, step: 'engine' }));

    await user.click(within(dialog).getByRole('button', { name: en.onbNext }));
    expect(within(dialog).getByRole('heading', { level: 2, name: en.onbTeamTitle })).toHaveFocus();
    await waitFor(() => expect(mock.onboarding()).toEqual({ done: false, step: 'team' }));

    await user.click(within(dialog).getByRole('button', { name: en.onbBack }));
    expect(within(dialog).getByRole('heading', { level: 2, name: en.onbEngineTitle })).toHaveFocus();
    await user.click(within(dialog).getByRole('button', { name: en.onbNext }));
    await user.click(within(dialog).getByRole('button', { name: en.onbNext }));
    expect(within(dialog).getByRole('heading', { level: 2, name: en.onbMessageTitle })).toHaveFocus();
    expect(within(dialog).getByText('Step 4 of 4')).toBeInTheDocument();
    await waitFor(() => expect(mock.onboarding()).toEqual({ done: false, step: 'message' }));
  });

  it('resumes at the saved step', async () => {
    await renderApp({ onboarding: { done: false, step: 'team' } });
    const dialog = await welcome();
    expect(within(dialog).getByRole('heading', { level: 2, name: en.onbTeamTitle })).toBeInTheDocument();
    expect(within(dialog).getByText('Step 3 of 4')).toBeInTheDocument();
  });

  it('Escape asks before skipping with Keep going focused; Escape backs out; Skip it ends for good', async () => {
    const { user, mock } = await renderApp({ onboarding: { done: false, step: 'engine' } });
    const dialog = await welcome();
    await waitFor(() => expect(within(dialog).getByRole('heading', { level: 2 })).toHaveFocus());
    await user.keyboard('{Escape}');
    const keep = within(dialog).getByRole('button', { name: en.onbSkipNo });
    expect(keep).toHaveFocus();
    expect(within(dialog).getByText(/You can open it again from the command palette/)).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(within(dialog).queryByRole('button', { name: en.onbSkipNo })).toBeNull();
    expect(within(dialog).getByRole('button', { name: en.onbSkip })).toHaveFocus();

    await user.click(within(dialog).getByRole('button', { name: en.onbSkip }));
    await user.click(within(dialog).getByRole('button', { name: en.onbSkipYes }));
    expect(screen.queryByRole('dialog', { name: en.onbLabel })).toBeNull();
    await waitFor(() => expect(mock.onboarding()).toEqual({ done: true, step: 'engine' }));
  });

  it('Tab stays inside the welcome', async () => {
    const { user } = await renderApp();
    const dialog = await welcome();
    await waitFor(() => expect(within(dialog).getByRole('heading', { level: 2 })).toHaveFocus());
    for (let i = 0; i < 12; i++) {
      await user.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
    await user.tab({ shift: true });
    expect(dialog.contains(document.activeElement)).toBe(true);
  });
});

describe('P5-F2 onboarding: the steps', () => {
  it('step 2 reuses the connect card: signed out has Sign in and Check again, never a password field', async () => {
    const { user, invoke } = await renderApp({ onboarding: { done: false, step: 'engine' }, detect: { state: 'signed_out' } });
    const dialog = await welcome();
    expect(await within(dialog).findByText(en.engineSignedOut)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: `${en.accSignIn}, Claude Code` })).toHaveClass('btn-primary');
    expect(within(dialog).getByText(en.engineNoPassword)).toBeInTheDocument();
    expect(dialog.querySelector('input[type="password"]')).toBeNull();
    const before = invoke.mock.calls.filter(([c]) => c === 'engine.detect').length;
    await user.click(within(dialog).getByRole('button', { name: en.engineRecheck }));
    await waitFor(() => expect(invoke.mock.calls.filter(([c]) => c === 'engine.detect').length).toBe(before + 1));
  });

  it('step 2 says so when the engine is ready', async () => {
    await renderApp({ onboarding: { done: false, step: 'engine' } });
    const dialog = await welcome();
    expect(await within(dialog).findByText(en.onbEngineReady.replace('{engine}', 'Claude Code'))).toBeInTheDocument();
  });

  it('step 3 shows the starter team with one-line roles, the room, the privacy line, and Rename opens the bot editor', async () => {
    const { user } = await renderApp({ onboarding: { done: false, step: 'team' } });
    const dialog = await welcome();
    const team = await within(dialog).findByRole('list', { name: en.onbTeamList });
    // A row per bot, then the room they share.
    const names = within(team).getAllByText(/./, { selector: '.onb-bot-name' }).map((el) => el.textContent);
    expect(names).toEqual(SAMPLE_BOTS.map((b) => b.name));
    // P12-B12: each bot's own description is its line.
    expect(within(team).getByText('I carry out tasks on your computer step by step.')).toBeInTheDocument();
    // The room comes from its own listRooms call, which can land after the bots on a slow runner.
    const roomName = await within(dialog).findByText(SAMPLE_ROOMS[0]?.name ?? '', { selector: '.onb-room bdi' });
    expect(roomName.tagName).toBe('BDI');
    expect(roomName.closest('li')).toHaveTextContent(en.onbTeamRoom);
    expect(roomName.closest('ul')).toBe(team);
    for (const name of within(team).getAllByText(/./, { selector: '.onb-bot-name' })) expect(name.tagName).toBe('BDI');
    expect(within(dialog).getByText(en.onbPrivacyTitle)).toBeInTheDocument();
    expect(within(dialog).getByText(new RegExp(en.onbMemory.slice(0, 40)))).toBeInTheDocument();
    await user.click(within(team).getByRole('button', { name: 'Rename General' }));
    const editor = await screen.findByRole('dialog', { name: /General/ });
    expect(editor).not.toBe(dialog);
    expect(dialog.closest('[inert]')).not.toBeNull();
  });

  it('step 2 copies the command through the preload when no window can be opened for the sign-in', async () => {
    const { user, mock } = await renderApp({ onboarding: { done: false, step: 'engine' }, detect: { state: 'signed_out' }, accountSignInProblem: 'no_terminal' });
    const dialog = await welcome();
    await user.click(await within(dialog).findByRole('button', { name: `${en.accSignIn}, Claude Code` }));
    await user.click(await within(dialog).findByRole('button', { name: en.engineCopy }));
    expect(await within(dialog).findByText(en.engineCopied)).toBeInTheDocument();
    expect(mock.copied).toEqual(['claude']);
  });

  it('step 2 looks again when the person comes back from signing in, and the first bot takes its place', async () => {
    let state: 'signed_out' | 'ready' = 'signed_out';
    const mock = createMockBridge({ onboarding: { done: false, step: 'engine' } });
    const bridge: MajarraBridge = {
      ...mock,
      invoke: ((channel: BridgeChannel, payload: unknown) =>
        channel === 'engine.detect' ? Promise.resolve({ ok: true, data: { state } }) : mock.invoke(channel, payload as never)) as MajarraBridge['invoke'],
    };
    render(<App bridge={bridge} />);
    const dialog = await welcome();
    expect(await within(dialog).findByText(en.engineSignedOut)).toBeInTheDocument();
    expect(dialog.querySelectorAll('.onb-planet')).toHaveLength(0);
    // Back in the window, still not signed in: the steps stay as they are.
    fireEvent.focus(window);
    await new Promise((r) => setTimeout(r, 20));
    expect(within(dialog).getByText(en.engineSignedOut)).toBeInTheDocument();
    state = 'ready';
    fireEvent.focus(window);
    expect(await within(dialog).findByText(en.onbEngineReady.replace('{engine}', 'Claude Code'))).toBeInTheDocument();
    expect(dialog.querySelectorAll('.onb-planet')).toHaveLength(1);
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it('the sky fills as the person goes: nobody, then every bot by name', async () => {
    const { user } = await renderApp();
    const dialog = await welcome();
    expect(dialog.querySelectorAll('.onb-planet')).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: en.onbStart }));
    await user.click(within(dialog).getByRole('button', { name: en.onbNext }));
    await waitFor(() =>
      expect([...dialog.querySelectorAll('.onb-planet')].map((el) => el.textContent)).toEqual(SAMPLE_BOTS.map((b) => b.name)),
    );
    // The list beside it says the same to a screen reader, so the sky itself is hidden from it.
    expect(dialog.querySelector('.onb-sky')).toHaveAttribute('aria-hidden', 'true');
  });

  it('one filled button at a time: Next steps back while the engine is still to install', async () => {
    await renderApp({ onboarding: { done: false, step: 'engine' }, detect: { state: 'not_installed' } });
    const dialog = await welcome();
    await within(dialog).findByText(en.engineNotInstalled);
    expect(dialog.querySelectorAll('.btn-primary')).toHaveLength(1);
    expect(within(dialog).getByRole('button', { name: en.onbNext })).not.toHaveClass('btn-primary');
  });

  it('step 4 offers three first messages and an empty page; the one picked goes to the composer', async () => {
    const { user } = await renderApp({ onboarding: { done: false, step: 'message' } });
    const dialog = await welcome();
    const starters = within(dialog).getAllByRole('radio');
    expect(starters).toHaveLength(4);
    expect(within(dialog).getByRole('radio', { name: en.onbStarter })).toBeChecked();
    await user.click(within(dialog).getByRole('radio', { name: en.onbStarterCompare }));
    await user.click(within(dialog).getByRole('button', { name: en.onbFinish }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: /message/i })).toHaveValue(en.onbStarterCompare));
  });

  it('step 4: writing your own starts with an empty composer', async () => {
    const { user } = await renderApp({ onboarding: { done: false, step: 'message' } });
    const dialog = await welcome();
    await user.click(within(dialog).getByRole('radio', { name: en.onbStarterOwn }));
    await user.click(within(dialog).getByRole('button', { name: en.onbFinish }));
    const box = screen.getByRole('textbox', { name: /message/i });
    await waitFor(() => expect(box).toHaveFocus());
    expect(box).toHaveValue('');
  });

  it('step 4 puts the starter suggestion in the composer and the cursor there, and ends the welcome', async () => {
    const { user, mock } = await renderApp({ onboarding: { done: false, step: 'message' } });
    const dialog = await welcome();
    expect(within(dialog).getByText(en.onbStarter)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: en.onbFinish }));
    expect(screen.queryByRole('dialog', { name: en.onbLabel })).toBeNull();
    const box = screen.getByRole('textbox', { name: /message/i });
    await waitFor(() => expect(box).toHaveFocus());
    expect(box).toHaveValue(en.onbStarter);
    await waitFor(() => expect(mock.onboarding()).toEqual({ done: true, step: 'message' }));
  });

  it('opens again from the palette with Show the welcome again, at step 1', async () => {
    const { user, mock } = await renderApp({ onboarding: { done: true, step: 'message' } });
    await screen.findByRole('navigation', { name: en.sideNav });
    fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', ctrlKey: true });
    await user.keyboard('welcome');
    await user.keyboard('{Enter}');
    const dialog = await welcome();
    expect(within(dialog).getByRole('heading', { level: 2, name: en.onbMeetTitle })).toBeInTheDocument();
    await waitFor(() => expect(mock.onboarding()).toEqual({ done: false, step: 'meet' }));
  });
});

describe('roleLine', () => {
  it('takes the sentence after "You are X." as the one-line role', () => {
    expect(roleLine('You are Researcher. Find, check and summarise information. Prefer primary sources.')).toBe(
      'Find, check and summarise information.',
    );
  });

  it('keeps a lone first sentence, shortens long ones and is empty for no prompt', () => {
    expect(roleLine("You are General, the person's all-round assistant in Majarra.")).toBe(
      "You are General, the person's all-round assistant in Majarra.",
    );
    const long = roleLine(`You are X. ${'word '.repeat(60)}end.`);
    expect(long.length).toBeLessThanOrEqual(110);
    expect(long.endsWith('…')).toBe(true);
    expect(roleLine('   ')).toBe('');
  });
});
