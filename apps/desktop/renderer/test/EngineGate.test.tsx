import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { EngineGate } from '../src/engines/EngineGate';
import { ENGINES } from '../src/engines/detect';
import { BRIDGE_CHANNELS, type MajarraBridge } from '../src/bridge';
import { createMockBridge } from '../src/mockBridge';
import en from '../src/i18n/en.json';

const claude = ENGINES.claude;

function renderGate(bridge: MajarraBridge) {
  const utils = render(
    <EngineGate bridge={bridge} />,
  );
  return { ...utils, user: userEvent.setup() };
}

describe('EngineGate (P1-F4b)', () => {
  it('asks main once on mount and shows the connect card while it checks', async () => {
    let answer: (v: unknown) => void = () => {};
    const invoke = vi.fn(() => new Promise((r) => (answer = r)));
    renderGate({ channels: BRIDGE_CHANNELS, invoke });
    const gate = screen.getByTestId('engine-gate');
    expect(gate).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('status')).toHaveTextContent(en.engineChecking);
    answer({ ok: true, data: { state: 'not_installed' } });
    expect(await screen.findByText(en.engineNotInstalled)).toBeInTheDocument();
    expect(gate).toHaveAttribute('aria-busy', 'false');
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith('engine.detect', {});
  });

  it('draws no strip while the first check runs: most days the engine is ready, and Home must not jump at every start', async () => {
    let answer: (v: unknown) => void = () => {};
    const invoke = vi.fn(() => new Promise((r) => (answer = r)));
    const { user } = renderGate({ channels: BRIDGE_CHANNELS, invoke });
    expect(screen.queryByRole('region', { name: claude.name })).toBeNull();
    expect(screen.queryByRole('heading')).toBeNull();
    answer({ ok: true, data: { state: 'signed_out' } });
    // Asked by the person, the check shows on the strip they pressed.
    await user.click(await screen.findByRole('button', { name: en.engineRecheck }));
    expect(screen.getByRole('region', { name: claude.name })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(en.engineChecking);
  });

  it('has a heading of the second level, under the name of the page', async () => {
    renderGate(createMockBridge({ detect: { state: 'not_installed' } }));
    expect(await screen.findByRole('heading', { level: 2, name: claude.name })).toBeInTheDocument();
  });

  it('hides itself once the engine is ready', async () => {
    renderGate(createMockBridge({ detect: { state: 'ready', version: '2.1.0' } }));
    await waitFor(() => expect(screen.getByTestId('engine-gate')).toHaveAttribute('aria-busy', 'false'));
    expect(screen.queryByRole('region', { name: 'Claude Code' })).toBeNull();
  });

  it.each([
    ['signed_out', en.engineSignedOut],
    ['unsupported_version', en.engineOldVersion],
  ] as const)('%s: shows the card with what to do', async (state, text) => {
    renderGate(createMockBridge({ detect: { state, version: '0.9.0' } }));
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Claude Code' })).toBeInTheDocument();
  });

  it('checks again on the recheck button and goes away once ready', async () => {
    const answers = [{ state: 'signed_out' }, { state: 'ready' }];
    const invoke = vi.fn(async () => ({ ok: true, data: answers.shift() }));
    const { user } = renderGate({ channels: BRIDGE_CHANNELS, invoke });
    await user.click(await screen.findByRole('button', { name: en.engineRecheck }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Claude Code' })).toBeNull());
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('shows a retry when the check fails', async () => {
    renderGate(createMockBridge({ fail: { 'engine.detect': 'NOT_IMPLEMENTED' } }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.engineCheckFailed);
    expect(screen.getByRole('button', { name: en.engineRecheck })).toBeInTheDocument();
  });

  it('opens the install page through the preload, not a new window', async () => {
    const mock = createMockBridge({ detect: { state: 'not_installed' } });
    const { user } = renderGate(mock);
    const link = await screen.findByRole('link', { name: /Open the install page/ });
    const opened = vi.spyOn(window, 'open');
    await user.click(link);
    expect(mock.opened).toEqual([claude.installUrl]);
    expect(opened).not.toHaveBeenCalled();
    expect(screen.queryByText(claude.installUrl)).toBeNull();
  });

  it('without a preload hook, leaves the install link to main (plain https target=_blank link)', async () => {
    const invoke = vi.fn(async () => ({ ok: true, data: { state: 'not_installed' } }));
    const { user } = renderGate({ channels: BRIDGE_CHANNELS, invoke });
    const link = await screen.findByRole('link', { name: /Open the install page/ });
    expect(link).toHaveAttribute('href', claude.installUrl);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    let prevented: boolean | undefined;
    const record = (e: MouseEvent) => {
      prevented = e.defaultPrevented;
      e.preventDefault(); // jsdom opens no windows; only record what React did.
    };
    document.addEventListener('click', record);
    await user.click(link);
    document.removeEventListener('click', record);
    expect(prevented).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the address to copy when the preload hook refuses', async () => {
    const invoke = vi.fn(async () => ({ ok: true, data: { state: 'not_installed' } }));
    const openExternal = vi.fn(async () => ({ ok: false, error: { code: 'FORBIDDEN_URL', message: 'no' } }));
    const { user } = renderGate({ channels: BRIDGE_CHANNELS, invoke, openExternal });
    await user.click(await screen.findByRole('link', { name: /Open the install page/ }));
    expect(openExternal).toHaveBeenCalledWith(claude.installUrl);
    expect(await screen.findByText(en.engineOpenFailed)).toBeInTheDocument();
    const url = screen.getByText((_, el) => el?.tagName === 'CODE' && el.textContent === claude.installUrl);
    expect(url.tagName).toBe('CODE');
  });

  it('copies the sign-in command through the preload copyText, not navigator.clipboard', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const mock = createMockBridge({ detect: { state: 'signed_out' } });
    const { user } = renderGate(mock);
    await user.click(await screen.findByRole('button', { name: en.engineCopy }));
    expect(mock.copied).toEqual([claude.signInCommand]);
    expect(writeText).not.toHaveBeenCalled();
    expect(await screen.findByRole('status')).toHaveTextContent(en.engineCopied);
  });

  it('shows the copy-by-hand line when the preload copyText answers false', async () => {
    const invoke = vi.fn(async () => ({ ok: true, data: { state: 'signed_out' } }));
    const copyText = vi.fn(async () => false);
    const { user } = renderGate({ channels: BRIDGE_CHANNELS, invoke, copyText });
    await user.click(await screen.findByRole('button', { name: en.engineCopy }));
    expect(copyText).toHaveBeenCalledWith(claude.signInCommand);
    expect(await screen.findByRole('status')).toHaveTextContent(en.engineCopyFailed);
  });

  it('never renders a password, token or text field in any state', async () => {
    for (const state of ['not_installed', 'signed_out', 'ready', 'unsupported_version'] as const) {
      const { container, unmount } = renderGate(createMockBridge({ detect: { state } }));
      await waitFor(() => expect(screen.getByTestId('engine-gate')).toHaveAttribute('aria-busy', 'false'));
      expect(container.querySelector('input, textarea, [contenteditable]'), state).toBeNull();
      unmount();
    }
  });
});

describe('App with the engine gate', () => {
  it('puts the connect card in the main area above the chat when the engine is not ready', async () => {
    render(
      <App bridge={createMockBridge({ detect: { state: 'signed_out' } })} />,
    );
    const main = screen.getByRole('main');
    expect(await screen.findByText(en.engineSignedOut)).toBeInTheDocument();
    expect(main).toContainElement(screen.getByRole('region', { name: 'Claude Code' }));
    expect(main).toContainElement(screen.getByRole('textbox'));
  });

  it('shows no connect card when the engine is ready', async () => {
    render(
      <App bridge={createMockBridge()} />,
    );
    await waitFor(() => expect(screen.getByTestId('engine-gate')).toHaveAttribute('aria-busy', 'false'));
    expect(screen.queryByRole('region', { name: 'Claude Code' })).toBeNull();
  });
});
