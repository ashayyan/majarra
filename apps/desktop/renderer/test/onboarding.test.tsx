import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { LocaleRoot, type Locale } from '../src/i18n';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_ROOMS, type MockBridgeOptions } from '../src/mockBridge';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import { roleLine } from '../src/onboarding/roleLine';

// P5-F2: first-run onboarding in the shell, against the typed mock bridge (main's strict rules).

const FRESH = { done: false, step: 'meet' } as const;

async function renderApp(options: MockBridgeOptions = {}, locale: Locale = 'en') {
  const mock = createMockBridge({ onboarding: FRESH, ...options, locale });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { ...mock, invoke: invoke as MajarraBridge['invoke'] };
  const user = userEvent.setup();
  render(
    <LocaleRoot initialLocale={locale} bridge={bridge}>
      <App bridge={bridge} />
    </LocaleRoot>,
  );
  return { user, mock, invoke };
}

const welcome = (name = 'Welcome to Majarra') => screen.findByRole('dialog', { name });

describe('P5-F2 onboarding: shown once, resumable, skippable', () => {
  it('opens on a fresh profile at step 1 with the heading focused, the progress and the language switch', async () => {
    await renderApp();
    const dialog = await welcome();
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog.querySelector('.onb-bar .majarra-mark')).toHaveAttribute('aria-hidden', 'true');
    expect(dialog.querySelector('.onb-sky .sprite-suhail')).toBeInTheDocument();
    const heading = within(dialog).getByRole('heading', { level: 2, name: 'Suhail will guide you' });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(within(dialog).getByText('Step 1 of 4')).toBeInTheDocument();
    expect(within(dialog).getByRole('group', { name: 'Language' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Skip the welcome' })).toBeInTheDocument();
  });

  it('is not shown once done, nor when main has no answer', async () => {
    await renderApp({ onboarding: { done: true, step: 'message' } });
    await screen.findByRole('navigation', { name: 'Galaxy' });
    expect(screen.queryByRole('dialog')).toBeNull();
    await renderApp({ fail: { 'settings.getOnboarding': 'NOT_IMPLEMENTED' } });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('walks the four steps, saves each, announces progress and moves focus to each heading', async () => {
    const { user, mock } = await renderApp();
    const dialog = await welcome();
    await user.click(within(dialog).getByRole('button', { name: 'Start' }));
    const engine = within(dialog).getByRole('heading', { level: 2, name: 'Connect your engine' });
    expect(engine).toHaveFocus();
    expect(within(dialog).getByText('Step 2 of 4')).toHaveAttribute('aria-live', 'polite');
    await waitFor(() => expect(mock.onboarding()).toEqual({ done: false, step: 'engine' }));

    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(within(dialog).getByRole('heading', { level: 2, name: 'Your team' })).toHaveFocus();
    await waitFor(() => expect(mock.onboarding()).toEqual({ done: false, step: 'team' }));

    await user.click(within(dialog).getByRole('button', { name: 'Back' }));
    expect(within(dialog).getByRole('heading', { level: 2, name: 'Connect your engine' })).toHaveFocus();
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(within(dialog).getByRole('heading', { level: 2, name: 'Your first message' })).toHaveFocus();
    expect(within(dialog).getByText('Step 4 of 4')).toBeInTheDocument();
    await waitFor(() => expect(mock.onboarding()).toEqual({ done: false, step: 'message' }));
  });

  it('resumes at the saved step', async () => {
    await renderApp({ onboarding: { done: false, step: 'team' } });
    const dialog = await welcome();
    expect(within(dialog).getByRole('heading', { level: 2, name: 'Your team' })).toBeInTheDocument();
    expect(within(dialog).getByText('Step 3 of 4')).toBeInTheDocument();
  });

  it('Escape asks before skipping with Keep going focused; Escape backs out; Skip it ends for good', async () => {
    const { user, mock } = await renderApp({ onboarding: { done: false, step: 'engine' } });
    const dialog = await welcome();
    await waitFor(() => expect(within(dialog).getByRole('heading', { level: 2 })).toHaveFocus());
    await user.keyboard('{Escape}');
    const keep = within(dialog).getByRole('button', { name: 'Keep going' });
    expect(keep).toHaveFocus();
    expect(within(dialog).getByText(/You can open it again from the command palette/)).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(within(dialog).queryByRole('button', { name: 'Keep going' })).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Skip the welcome' })).toHaveFocus();

    await user.click(within(dialog).getByRole('button', { name: 'Skip the welcome' }));
    await user.click(within(dialog).getByRole('button', { name: 'Skip it' }));
    expect(screen.queryByRole('dialog', { name: 'Welcome to Majarra' })).toBeNull();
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
  it('step 2 reuses the connect card: signed out shows the command to copy and Check again, never a password field', async () => {
    const { user, invoke } = await renderApp({ onboarding: { done: false, step: 'engine' }, detect: { state: 'signed_out' } });
    const dialog = await welcome();
    expect(await within(dialog).findByText('Installed, but you are not signed in yet.')).toBeInTheDocument();
    expect(within(dialog).getByText('claude', { selector: 'code' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Copy the command' })).toBeInTheDocument();
    expect(dialog.querySelector('input[type="password"]')).toBeNull();
    const before = invoke.mock.calls.filter(([c]) => c === 'engine.detect').length;
    await user.click(within(dialog).getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(invoke.mock.calls.filter(([c]) => c === 'engine.detect').length).toBe(before + 1));
  });

  it('step 2 says so when the engine is ready', async () => {
    await renderApp({ onboarding: { done: false, step: 'engine' } });
    const dialog = await welcome();
    expect(await within(dialog).findByText('Connected. Your bots will use Claude Code.')).toBeInTheDocument();
  });

  it('step 3 shows the starter team with one-line roles, the room, the privacy line, and Rename opens the bot editor', async () => {
    const { user } = await renderApp({ onboarding: { done: false, step: 'team' } });
    const dialog = await welcome();
    const team = await within(dialog).findByRole('list', { name: 'Your bots' });
    const rows = within(team).getAllByRole('listitem');
    expect(rows).toHaveLength(SAMPLE_BOTS.length);
    // P12-B12: each bot's own description is its line.
    expect(within(team).getByText('I carry out tasks on your computer step by step.')).toBeInTheDocument();
    // The room comes from its own listRooms call, which can land after the bots on a slow runner.
    const roomName = await within(dialog).findByText(SAMPLE_ROOMS[0]?.name ?? '', { selector: '.onb-room bdi' });
    expect(roomName.tagName).toBe('BDI');
    expect(roomName.previousElementSibling).toHaveTextContent('Room:');
    for (const name of within(team).getAllByText(/./, { selector: '.onb-bot-name' })) expect(name.tagName).toBe('BDI');
    expect(within(dialog).getByText(/stays on this PC/)).toBeInTheDocument();
    expect(within(dialog).getByText(/forget/)).toBeInTheDocument();
    await user.click(within(team).getByRole('button', { name: 'Rename General' }));
    const editor = await screen.findByRole('dialog', { name: /General/ });
    expect(editor).not.toBe(dialog);
    expect(dialog.closest('[inert]')).not.toBeNull();
  });

  it('step 4 puts the starter suggestion in the composer and the cursor there, and ends the welcome', async () => {
    const { user, mock } = await renderApp({ onboarding: { done: false, step: 'message' } });
    const dialog = await welcome();
    expect(within(dialog).getByText('Tidy my Downloads folder and send me a summary')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Start writing' }));
    expect(screen.queryByRole('dialog', { name: 'Welcome to Majarra' })).toBeNull();
    const box = screen.getByRole('textbox', { name: /message/i });
    await waitFor(() => expect(box).toHaveFocus());
    expect(box).toHaveValue('Tidy my Downloads folder and send me a summary');
    await waitFor(() => expect(mock.onboarding()).toEqual({ done: true, step: 'message' }));
  });

  it('opens again from the palette with Show the welcome again, at step 1', async () => {
    const { user, mock } = await renderApp({ onboarding: { done: true, step: 'message' } });
    await screen.findByRole('navigation', { name: 'Galaxy' });
    fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', ctrlKey: true });
    await user.keyboard('welcome');
    await user.keyboard('{Enter}');
    const dialog = await welcome();
    expect(within(dialog).getByRole('heading', { level: 2, name: 'Suhail will guide you' })).toBeInTheDocument();
    await waitFor(() => expect(mock.onboarding()).toEqual({ done: false, step: 'meet' }));
  });
});

describe('P5-F2 onboarding in Arabic', () => {
  it('speaks Arabic, right to left, and the language switch changes it in place', async () => {
    const { user } = await renderApp({}, 'ar');
    const dialog = await welcome('أهلًا بك في مجرة');
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
    expect(within(dialog).getByText('الخطوة 1 من 4')).toBeInTheDocument();
    expect(within(dialog).getByRole('heading', { level: 2, name: 'سهيل يدلّك على الطريق' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'English' }));
    expect(await welcome()).toBeInTheDocument();
    expect(document.documentElement).toHaveAttribute('dir', 'ltr');
  });

  it('opens from the palette by its Arabic words too', async () => {
    const { user } = await renderApp({ onboarding: { done: true, step: 'meet' } }, 'ar');
    await screen.findByRole('navigation', { name: 'المجرة' });
    fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', ctrlKey: true });
    await user.keyboard('الترحيب');
    await user.keyboard('{Enter}');
    expect(await welcome('أهلًا بك في مجرة')).toBeInTheDocument();
  });
});

describe('roleLine', () => {
  it('takes the sentence after "You are X." as the one-line role', () => {
    expect(roleLine('You are Researcher. Find, check and summarise information. Prefer primary sources.')).toBe(
      'Find, check and summarise information.',
    );
    expect(roleLine('أنت «الباحث». ابحث عن المعلومات وتحقّق منها ولخّصها. فضّل المصادر الأصلية.')).toBe(
      'ابحث عن المعلومات وتحقّق منها ولخّصها.',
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
