import { describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TerminalPanel, type TerminalScreen, type TerminalScreenFactory } from '../src/code/TerminalPanel';
import { writeTerminal } from '../src/code/terminal-api';
import { I18nProvider } from '../src/i18n';
import type { MajarraBridge } from '../src/bridge';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';

/** P7-B6: the coding chat's terminal over the mock bridge, drawn on a fake screen (jsdom has no layout). */

const THREAD = SAMPLE_THREADS[0]?.id as string;

class FakeScreen implements TerminalScreen {
  cols = 80;
  rows = 24;
  text = '';
  disposed = false;
  input: ((d: string) => void) | null = null;
  resize: ((c: number, r: number) => void) | null = null;
  write(d: string) {
    this.text += d;
  }
  onInput(l: (d: string) => void) {
    this.input = l;
  }
  fit() {}
  onResize(l: (c: number, r: number) => void) {
    this.resize = l;
  }
  dispose() {
    this.disposed = true;
  }
}

type Calls = [string, unknown][];

function spyBridge(): { bridge: MajarraBridge; calls: Calls } {
  const mock = createMockBridge({ threads: SAMPLE_THREADS });
  const calls: Calls = [];
  const bridge: MajarraBridge = {
    ...mock,
    invoke: (channel, payload) => {
      calls.push([channel, payload]);
      return mock.invoke(channel, payload);
    },
  };
  return { bridge, calls };
}

function show(bridge: MajarraBridge, locale: 'ar' | 'en' = 'ar') {
  const screens: FakeScreen[] = [];
  const factory: TerminalScreenFactory = () => {
    const s = new FakeScreen();
    screens.push(s);
    return s;
  };
  const view = render(
    <I18nProvider locale={locale}>
      <TerminalPanel bridge={bridge} threadId={THREAD} onClose={() => view.unmount()} screen={factory} />
    </I18nProvider>,
  );
  return { screens, view };
}

describe('TerminalPanel (P7-B6)', () => {
  it('opens a shell in the chat git copy, shows what it prints and sends what is typed', async () => {
    const { bridge, calls } = spyBridge();
    await bridge.invoke('worktree.create', { threadId: THREAD });
    const { screens } = show(bridge);
    await waitFor(() => expect(screens[0]?.text).toContain('PS sample> '));
    expect(calls.find((c) => c[0] === 'terminal.open')?.[1]).toEqual({ threadId: THREAD, cols: 80, rows: 24 });
    screens[0]?.input?.('dir\r');
    await waitFor(() => expect(screens[0]?.text).toContain('dir'));
    screens[0]?.resize?.(120, 40);
    await waitFor(() => expect(calls.some((c) => c[0] === 'terminal.resize')).toBe(true));
    expect(screen.getByTestId('terminal-screen').getAttribute('dir')).toBe('ltr');
  });

  it('closing the panel ends the shell', async () => {
    const { bridge, calls } = spyBridge();
    await bridge.invoke('worktree.create', { threadId: THREAD });
    const { screens } = show(bridge);
    await waitFor(() => expect(screens[0]?.text).toContain('PS sample> '));
    await userEvent.setup().click(screen.getByRole('button', { name: ar.terminalClose }));
    await waitFor(() => expect(calls.some((c) => c[0] === 'terminal.kill')).toBe(true));
    expect(screens[0]?.disposed).toBe(true);
  });

  it('a chat without a git copy says so in Arabic', async () => {
    const { bridge } = spyBridge();
    show(bridge);
    expect(await screen.findByText(ar.terminalNoWorktree)).toBeTruthy();
  });

  it('says so in English too', async () => {
    const { bridge } = spyBridge();
    show(bridge, 'en');
    expect(await screen.findByText(en.terminalNoWorktree)).toBeTruthy();
  });

  it('a long paste goes in several writes', async () => {
    const { bridge, calls } = spyBridge();
    await bridge.invoke('worktree.create', { threadId: THREAD });
    const opened = (await bridge.invoke('terminal.open', { threadId: THREAD, cols: 80, rows: 24 })) as {
      data: { terminal: { terminalId: string } };
    };
    expect(await writeTerminal(bridge, opened.data.terminal.terminalId, 'x'.repeat(8_001))).toBe(true);
    expect(calls.filter((c) => c[0] === 'terminal.write')).toHaveLength(2);
  });
});
