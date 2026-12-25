import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import { EngineConnect } from '../src/engines/EngineConnect';
import { EngineGate } from '../src/engines/EngineGate';
import { ENGINES } from '../src/engines/detect';
import { ToolInstall } from '../src/engines/ToolInstall';
import en from '../src/i18n/en.json';
import { createMockBridge, SAMPLE_ACCOUNTS } from '../src/mockBridge';

const LINE = 'irm https://claude.ai/install.ps1 | iex';
const CLAUDE = { id: 'claude', name: 'Claude Code', state: 'missing', line: LINE, updateLine: 'claude update', needs: null, page: 'https://code.claude.com/docs/en/setup' };
const fill = (words: string, name: string) => words.replaceAll('{name}', name);

function bridgeWith(tools: Record<string, unknown>[], start: () => unknown = () => ({ ok: true })) {
  const list = vi.fn(() => ({ tools: structuredClone(tools) }));
  const mock = createMockBridge();
  const asked: [string, unknown][] = [];
  const invoke = async (channel: BridgeChannel, payload: unknown) => {
    asked.push([channel, payload]);
    if (channel === 'toolInstall.list') return { ok: true, data: list() };
    if (channel === 'toolInstall.start') return { ok: true, data: start() };
    return mock.invoke(channel, payload as never);
  };
  const bridge = { channels: mock.channels, invoke } as unknown as MajarraBridge;
  return { bridge, list, asked, sent: (channel: string) => asked.filter(([c]) => c === channel).map(([, p]) => p) };
}

const name = (words: string, tool = 'Claude Code') => en.actionNamed.replace('{action}', words).replace('{name}', tool);

async function open(bridge: MajarraBridge, props: Partial<Parameters<typeof ToolInstall>[0]> = {}) {
  const onDone = vi.fn();
  render(<ToolInstall bridge={bridge} engine="claude" action="install" onDone={onDone} {...props} />);
  await userEvent.click(screen.getByRole('button'));
  return { onDone, sheet: within(await screen.findByRole('dialog')) };
}

afterEach(() => vi.useRealTimers());

describe('installing a tool', () => {
  it('the sheet shows the line it will send', async () => {
    const { bridge, sent } = bridgeWith([CLAUDE]);
    const { sheet } = await open(bridge);
    expect(await sheet.findByText(LINE, { selector: 'code' })).toBeVisible();
    expect(sheet.getByText(en.modelInstallWindow)).toBeVisible();
    expect(sheet.getByRole('link')).toHaveAttribute('href', CLAUDE.page);
    expect(sent('toolInstall.start')).toEqual([]);
    await userEvent.click(sheet.getByRole('button', { name: en.modelInstall }));
    expect(sent('toolInstall.start')).toEqual([{ id: 'claude', action: 'install', line: LINE }]);
  });

  it('an update shows the line for the update', async () => {
    const { bridge, sent } = bridgeWith([{ ...CLAUDE, state: 'installed' }]);
    const { sheet, onDone } = await open(bridge, { action: 'update' });
    expect(await sheet.findByText('claude update')).toBeVisible();
    await userEvent.click(sheet.getByRole('button', { name: en.modelUpdate }));
    expect(sent('toolInstall.start')).toEqual([{ id: 'claude', action: 'update', line: 'claude update' }]);
    await userEvent.click(await sheet.findByRole('button', { name: en.modelUpdateDone }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onDone).toHaveBeenCalledOnce();
  });

  it('a tool with no checked line shows only its page', async () => {
    const { bridge } = bridgeWith([{ ...CLAUDE, id: 'cursor', name: 'Cursor', line: null, updateLine: null, page: 'https://cursor.com/cli' }]);
    const { sheet } = await open(bridge, { engine: 'cursor' });
    expect(await sheet.findByRole('link')).toHaveAttribute('href', 'https://cursor.com/cli');
    expect(sheet.getByText(fill(en.modelInstallPageOnly, 'Cursor'))).toBeVisible();
    expect(sheet.queryByRole('button', { name: en.modelInstall })).not.toBeInTheDocument();
    expect(document.querySelector('code')).toBeNull();
  });

  it('after a problem "changed" the new line is shown and nothing runs', async () => {
    const tools = [CLAUDE];
    const { bridge, sent } = bridgeWith(tools, () => {
      tools[0] = { ...CLAUDE, line: 'irm https://claude.ai/new.ps1 | iex' };
      return { ok: false, problem: 'changed' };
    });
    const { sheet } = await open(bridge);
    await userEvent.click(await sheet.findByRole('button', { name: en.modelInstall }));
    expect(await sheet.findByRole('alert')).toHaveTextContent(en.modelInstallChanged);
    expect(sheet.getByText('irm https://claude.ai/new.ps1 | iex')).toBeVisible();
    expect(sheet.queryByText(LINE)).not.toBeInTheDocument();
    expect(sent('toolInstall.start')).toHaveLength(1);
    expect(sheet.queryByText(en.modelInstallRunning)).not.toBeInTheDocument();
  });

  it.each([
    ['running', fill(en.modelInstallBusy, 'Claude Code')],
    ['no_terminal', en.modelInstallNoWindow],
    ['failed', en.modelInstallFailed],
    ['something new', en.modelInstallFailed],
  ])('says why it did not start: %s', async (problem, words) => {
    const { bridge } = bridgeWith([CLAUDE], () => ({ ok: false, problem }));
    const { sheet } = await open(bridge);
    await userEvent.click(await sheet.findByRole('button', { name: en.modelInstall }));
    expect(await sheet.findByRole('alert')).toHaveTextContent(words);
    expect(sheet.getByRole('button', { name: en.modelInstall })).toHaveFocus();
  });

  it.each([
    ['node', en.modelInstallNeedsNode, 'https://nodejs.org/'],
    ['winget', en.modelInstallNeedsWinget, 'https://apps.microsoft.com/detail/9nblggh4nns1'],
  ])('says before the press what the line needs, and after it where to get it: %s', async (needs, before, page) => {
    const { bridge } = bridgeWith([{ ...CLAUDE, needs }], () => ({ ok: false, problem: 'needs_missing' }));
    const { sheet } = await open(bridge);
    expect(await sheet.findByText(before)).toBeVisible();
    await userEvent.click(sheet.getByRole('button', { name: en.modelInstall }));
    expect(within(await sheet.findByRole('alert')).getByRole('link')).toHaveAttribute('href', page);
  });

  it('waits for the install, sees it by itself, and goes on to the tool’s own sign-in', async () => {
    const tools = [CLAUDE];
    const { bridge, sent } = bridgeWith(tools);
    const { sheet, onDone } = await open(bridge);
    await userEvent.click(await sheet.findByRole('button', { name: en.modelInstall }));
    expect(await sheet.findByText(en.modelInstallRunning)).toBeVisible();
    await userEvent.click(sheet.getByRole('button', { name: en.modelCheckNow }));
    expect(await sheet.findByText(fill(en.modelInstallNotYet, 'Claude Code'))).toBeVisible();
    // The person comes back from the other window.
    tools[0] = { ...CLAUDE, state: 'installed' };
    act(() => void window.dispatchEvent(new Event('focus')));
    const signIn = await sheet.findByRole('button', { name: en.accSignIn });
    expect(sheet.getByText(fill(en.modelInstalled, 'Claude Code'))).toBeVisible();
    await waitFor(() => expect(signIn).toHaveFocus());
    await userEvent.click(signIn);
    expect(sent('accounts.signIn')).toEqual([{ accountId: SAMPLE_ACCOUNTS[0]?.accountId }]);
    expect(await sheet.findByText(fill(en.modelSignInOpened, 'Claude Code'))).toBeVisible();
    expect(onDone).not.toHaveBeenCalled();
    await userEvent.click(sheet.getByRole('button', { name: en.modelInstallDone }));
    expect(onDone).toHaveBeenCalledOnce();
  });

  it('a list that could not be read can be read again', async () => {
    const { bridge, list } = bridgeWith([CLAUDE]);
    list.mockImplementationOnce(() => null as never);
    const { sheet } = await open(bridge);
    expect(await sheet.findByRole('alert')).toHaveTextContent(en.modelInstallLoadFailed);
    await userEvent.click(sheet.getByRole('button', { name: en.retry }));
    expect(await sheet.findByText(LINE)).toBeVisible();
  });

  it('keyboard and focus return', async () => {
    const { bridge, sent } = bridgeWith([CLAUDE]);
    const { onDone, sheet } = await open(bridge);
    const opener = document.querySelector<HTMLElement>('.btn') as HTMLElement;
    await waitFor(() => expect(sheet.getByRole('button', { name: en.modelInstall })).toHaveFocus());
    const dialog = screen.getByRole('dialog');
    for (let i = 0; i < 6; i += 1) {
      await userEvent.tab();
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
    }
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
    expect(sent('toolInstall.start')).toEqual([]);
    // Nothing was started, so there is nothing to look for.
    expect(onDone).not.toHaveBeenCalled();
  });
});

describe('the way in to a tool', () => {
  const status = (state: 'not_installed' | 'signed_out' | 'unsupported_version') => ({ kind: 'detected', result: { state } }) as const;
  const show = (state: Parameters<typeof status>[0], bridge: MajarraBridge = createMockBridge()) => {
    const onRecheck = vi.fn();
    render(<EngineConnect bridge={bridge} engine={ENGINES.claude} status={status(state)} onRecheck={onRecheck} />);
    return onRecheck;
  };

  it('has one filled button for what comes next', () => {
    show('not_installed');
    expect(screen.getByRole('button', { name: name(en.modelInstall) })).toHaveClass('btn-primary');
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('signs in without a terminal, and looks again when the person comes back', async () => {
    const mock = createMockBridge();
    const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
    const onRecheck = show('signed_out', { channels: mock.channels, invoke } as unknown as MajarraBridge);
    expect(screen.queryByText(ENGINES.claude.signInCommand, { selector: 'code' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: name(en.accSignIn) }));
    expect(invoke).toHaveBeenCalledWith('accounts.signIn', { accountId: SAMPLE_ACCOUNTS[0]?.accountId });
    expect(await screen.findByRole('status')).toHaveTextContent(fill(en.modelSignInOpened, 'Claude Code'));
    act(() => void window.dispatchEvent(new Event('focus')));
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(onRecheck).toHaveBeenCalledOnce();
  });

  it('adds the subscription first when there is none', async () => {
    const mock = createMockBridge({ accounts: [] });
    const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
    show('signed_out', { channels: mock.channels, invoke } as unknown as MajarraBridge);
    await userEvent.click(screen.getByRole('button', { name: name(en.accSignIn) }));
    await screen.findByRole('status');
    expect(invoke).toHaveBeenCalledWith('accounts.add', { kind: 'claude_plan', engine: 'claude', label: 'Claude Code' });
  });

  it('shows the steps to do it by hand only when the sign-in could not be opened', async () => {
    show('signed_out', createMockBridge({ accountSignInProblem: 'no_terminal' }));
    await userEvent.click(screen.getByRole('button', { name: name(en.accSignIn) }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.accSignInNoTerminal);
    expect(screen.getByText(ENGINES.claude.signInCommand, { selector: 'code' })).toBeVisible();
  });

  it('keeps the keyboard in the card while it checks again', async () => {
    render(<EngineGate bridge={createMockBridge({ detect: { state: 'signed_out' } })} />);
    await userEvent.click(await screen.findByRole('button', { name: en.engineRecheck }));
    expect(screen.getByRole('region', { name: 'Claude Code' })).toContainElement(document.activeElement as HTMLElement);
  });
});
