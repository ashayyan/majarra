import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useState } from 'react';
import { useShellLayout } from '../src/shell/useShellLayout';
import { WorkPanel, WorkPanelSlot } from '../src/shell/WorkPanel';
import {
  createWorkPanelStore,
  useWorkPanel,
  WORK_PANEL_DEFAULT,
  WORK_PANEL_MAX,
  WORK_PANEL_MIN,
  WORK_TABS,
  WorkPanelContext,
  type WorkPanelStore,
  type WorkTab,
} from '../src/shell/workPanelStore';
import { fakeWindow } from './helpers';
import en from '../src/i18n/en.json';

const NAMES: Readonly<Record<WorkTab, string>> = {
  plan: en.workTabPlan,
  browser: en.workTabBrowser,
  files: en.workTabFiles,
  changes: en.codeOpen,
  terminal: en.terminalOpen,
  team: en.teamTab,
  board: en.boardTab,
  side: en.chatSideTab,
};

/** Counts how often it was put on screen from nothing: a terminal that is unmounted loses its shell. */
function Shell({ onMount }: { onMount: () => void }) {
  useEffect(onMount, [onMount]);
  return <div data-testid="shell">$</div>;
}

interface StageProps {
  store: WorkPanelStore;
  tabs: readonly WorkTab[];
  chat?: string;
  covered?: boolean;
  onMount?: () => void;
}

function Stage({ store, tabs, chat = 't1', covered = false, onMount = () => undefined }: StageProps) {
  const [ctx, setCtx] = useState({ store, chat, covered });
  if (ctx.chat !== chat || ctx.covered !== covered) setCtx({ store, chat, covered });
  const layout = useShellLayout();
  return (
    <WorkPanelContext value={ctx}>
      <main>
        {tabs.map((tab) => (
          <WorkPanelSlot key={tab} tab={tab}>
            {tab === 'terminal' ? <Shell onMount={onMount} /> : <p>{`${tab} body`}</p>}
          </WorkPanelSlot>
        ))}
        <Toggle chat={chat} />
      </main>
      <WorkPanel layout={layout} />
    </WorkPanelContext>
  );
}

function Toggle({ chat }: { chat: string }) {
  const panel = useWorkPanel(chat);
  return (
    <button type="button" data-panel-toggle="" onClick={() => (panel.open ? panel.close() : panel.show(panel.tab))}>
      switch
    </button>
  );
}

const panelEl = () => screen.getByRole('complementary', { name: en.workPanel, hidden: true });
const tabNames = () => within(panelEl()).queryAllByRole('tab', { hidden: true }).map((tab) => tab.textContent);

let win: ReturnType<typeof fakeWindow> | null = null;
afterEach(() => {
  win?.restore();
  win = null;
});

describe('work panel: tabs', () => {
  it('lists its tabs as data, in the order of the design', () => {
    expect(WORK_TABS.map((t) => t.id)).toEqual(['plan', 'team', 'browser', 'files', 'board', 'changes', 'terminal', 'side']);
    for (const tab of WORK_TABS) expect(en[tab.name], tab.id).toBe(NAMES[tab.id]);
  });

  it('shows a tab only when it has something in it', () => {
    const store = createWorkPanelStore();
    const { rerender } = render(<Stage store={store} tabs={['plan', 'files']} />);
    act(() => store.show('t1', 'files'));
    expect(tabNames()).toEqual([NAMES.plan, NAMES.files]);
    expect(within(panelEl()).getByRole('tab', { name: NAMES.files })).toHaveAttribute('aria-selected', 'true');
    rerender(<Stage store={store} tabs={['plan']} />);
    expect(tabNames()).toEqual([NAMES.plan]);
    expect(within(panelEl()).getByRole('tab', { name: NAMES.plan })).toHaveAttribute('aria-selected', 'true');
  });

  it('stays shut and out of reach with nothing in it', () => {
    const store = createWorkPanelStore();
    render(<Stage store={store} tabs={[]} />);
    act(() => store.show('t1', 'plan'));
    expect(panelEl()).toHaveAttribute('data-open', 'false');
    expect(panelEl()).toHaveAttribute('inert');
  });

  it('moves between tabs with the arrow keys, Home and End', async () => {
    const user = userEvent.setup();
    const store = createWorkPanelStore();
    render(<Stage store={store} tabs={['plan', 'files', 'terminal']} />);
    act(() => store.show('t1', 'plan'));
    act(() => screen.getByRole('tab', { name: NAMES.plan }).focus());
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: NAMES.files })).toHaveFocus();
    expect(screen.getByRole('tabpanel')).toHaveTextContent('files body');
    await user.keyboard('{End}');
    expect(screen.getByRole('tab', { name: NAMES.terminal })).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: NAMES.plan })).toHaveFocus();
    expect(screen.getAllByRole('tab').filter((tab) => tab.tabIndex === 0)).toHaveLength(1);
  });

  it('leaves for the next tab when the open one is put away, and shuts after the last', () => {
    const store = createWorkPanelStore();
    const { rerender } = render(<Stage store={store} tabs={['files', 'terminal']} />);
    act(() => store.show('t1', 'terminal'));
    act(() => store.leave('t1', 'terminal'));
    rerender(<Stage store={store} tabs={['files']} />);
    expect(panelEl()).toHaveAttribute('data-open', 'true');
    act(() => store.leave('t1', 'files'));
    rerender(<Stage store={store} tabs={[]} />);
    expect(panelEl()).toHaveAttribute('data-open', 'false');
    // A run that starts later fills the Plan tab but does not open the panel by itself.
    rerender(<Stage store={store} tabs={['plan']} />);
    expect(panelEl()).toHaveAttribute('data-open', 'false');
  });

  it('remembers for each chat whether it is open and on which tab', () => {
    const store = createWorkPanelStore();
    const { rerender } = render(<Stage store={store} tabs={['plan', 'files']} chat="a" />);
    act(() => store.show('a', 'files'));
    rerender(<Stage store={store} tabs={['plan', 'files']} chat="b" />);
    expect(panelEl()).toHaveAttribute('data-open', 'false');
    rerender(<Stage store={store} tabs={['plan', 'files']} chat="a" />);
    expect(panelEl()).toHaveAttribute('data-open', 'true');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('files body');
  });

  it('keeps what a new chat had open once the chat is saved under its own id', () => {
    const store = createWorkPanelStore();
    act(() => store.show('new-1', 'files'));
    store.carry('new-1', 't9');
    render(<Stage store={store} tabs={['files']} chat="t9" />);
    expect(panelEl()).toHaveAttribute('data-open', 'true');
  });

  it('hides under a screen that covers the chat and comes back after it', () => {
    const store = createWorkPanelStore();
    const { rerender } = render(<Stage store={store} tabs={['plan']} />);
    act(() => store.show('t1', 'plan'));
    rerender(<Stage store={store} tabs={['plan']} covered />);
    expect(panelEl()).toHaveAttribute('data-open', 'false');
    rerender(<Stage store={store} tabs={['plan']} />);
    expect(panelEl()).toHaveAttribute('data-open', 'true');
  });
});

describe('work panel: a plan opens it by itself', () => {
  it('once per chat, and never again after the person closed it', () => {
    const store = createWorkPanelStore();
    render(<Stage store={store} tabs={['plan']} />);
    act(() => store.once('plan:t1', 't1', 'plan'));
    expect(panelEl()).toHaveAttribute('data-open', 'true');
    act(() => store.close('t1'));
    act(() => store.once('plan:t1', 't1', 'plan'));
    expect(panelEl()).toHaveAttribute('data-open', 'false');
  });

  it('remembers that across a restart, and another chat still opens', () => {
    createWorkPanelStore().once('plan:t1', 't1', 'plan');
    const store = createWorkPanelStore();
    render(<Stage store={store} tabs={['plan']} />);
    act(() => store.once('plan:t1', 't1', 'plan'));
    expect(panelEl()).toHaveAttribute('data-open', 'false');
    act(() => store.once('plan:t2', 't1', 'plan'));
    expect(panelEl()).toHaveAttribute('data-open', 'true');
  });
});

describe('work panel: width', () => {
  it('starts at 440, stays between 360 and 720, and is kept on this device', () => {
    expect([WORK_PANEL_MIN, WORK_PANEL_DEFAULT, WORK_PANEL_MAX]).toEqual([360, 440, 720]);
    const store = createWorkPanelStore();
    expect(store.get().width).toBe(440);
    store.setWidth(1200);
    expect(store.get().width).toBe(720);
    store.setWidth(10);
    expect(store.get().width).toBe(360);
    store.setWidth(515);
    expect(createWorkPanelStore().get().width).toBe(515);
  });

  it('reads a broken saved width as the default', () => {
    localStorage.setItem('majarra.work-panel.width', 'wide');
    expect(createWorkPanelStore().get().width).toBe(440);
  });

  it('is resized from the keyboard and by dragging, and the terminal stays mounted', () => {
    win = fakeWindow(1920);
    const onMount = vi.fn();
    const store = createWorkPanelStore();
    render(<Stage store={store} tabs={['terminal']} onMount={onMount} />);
    act(() => store.show('t1', 'terminal'));
    const handle = screen.getByRole('separator', { name: en.workPanelResize });
    expect(handle).toHaveAttribute('aria-valuenow', '440');
    fireEvent.keyDown(handle, { key: 'ArrowLeft' });
    expect(store.get().width).toBeGreaterThan(440);
    fireEvent.keyDown(handle, { key: 'Home' });
    expect(handle).toHaveAttribute('aria-valuenow', '360');
    fireEvent.keyDown(handle, { key: 'End' });
    expect(handle).toHaveAttribute('aria-valuenow', '720');
    act(() => store.setWidth(440));
    fireEvent.pointerDown(handle, { button: 0, clientX: 1000, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 900, pointerId: 1 });
    fireEvent.pointerUp(handle, { clientX: 900, pointerId: 1 });
    expect(store.get().width).toBe(540);
    expect(onMount).toHaveBeenCalledTimes(1);
  });
});

describe('work panel: a window with less room than the width asked for', () => {
  const edge = () => screen.getByRole('separator', { name: en.workPanelResize });

  it('says and moves the width on screen, and keeps the one the person chose', () => {
    // 1200 less the sidebar (268) and the least a chat needs (400).
    win = fakeWindow(1200);
    const store = createWorkPanelStore();
    render(<Stage store={store} tabs={['plan']} />);
    act(() => store.show('t1', 'plan'));
    act(() => store.setWidth(700));
    expect(edge()).toHaveAttribute('aria-valuemax', '532');
    expect(edge()).toHaveAttribute('aria-valuenow', '532');
    // As wide as it goes: nothing happens, and the wider choice is not lost.
    fireEvent.keyDown(edge(), { key: 'ArrowLeft' });
    expect(store.get().width).toBe(700);
    win.resize(1920);
    expect(edge()).toHaveAttribute('aria-valuemax', '720');
    expect(edge()).toHaveAttribute('aria-valuenow', '700');
    // One step from what is on screen, never from a width nobody sees.
    win.resize(1200);
    fireEvent.keyDown(edge(), { key: 'ArrowRight' });
    expect(edge()).toHaveAttribute('aria-valuenow', '508');
    fireEvent.pointerDown(edge(), { button: 0, clientX: 700, pointerId: 1 });
    fireEvent.pointerMove(edge(), { clientX: 100, pointerId: 1 });
    fireEvent.pointerUp(edge(), { clientX: 100, pointerId: 1 });
    expect(store.get().width).toBe(532);
  });

  it('has the sidebar\'s room too under 1100', () => {
    win = fakeWindow(900);
    const store = createWorkPanelStore();
    render(<Stage store={store} tabs={['plan']} />);
    act(() => store.show('t1', 'plan'));
    expect(edge()).toHaveAttribute('aria-valuemax', '540');
    win.resize(760);
    expect(edge()).toHaveAttribute('aria-valuemax', '400');
    expect(edge()).toHaveAttribute('aria-valuenow', '400');
  });
});

describe('work panel: a window resized across both breaks', () => {
  it('keeps the panel, its tab and the terminal session', () => {
    win = fakeWindow(1440);
    const onMount = vi.fn();
    const store = createWorkPanelStore();
    render(<Stage store={store} tabs={['plan', 'terminal']} onMount={onMount} />);
    act(() => store.show('t1', 'terminal'));
    const shell = screen.getByTestId('shell');
    for (const width of [1000, 700, 390, 1000, 1440]) {
      win.resize(width);
      expect(panelEl(), String(width)).toHaveAttribute('data-open', 'true');
      expect(screen.getByRole('tab', { name: NAMES.terminal })).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByTestId('shell')).toBe(shell);
    }
    // Shut and opened again, and looked away from: still the same shell.
    act(() => store.close('t1'));
    act(() => store.show('t1', 'plan'));
    act(() => store.show('t1', 'terminal'));
    expect(screen.getByTestId('shell')).toBe(shell);
    expect(onMount).toHaveBeenCalledTimes(1);
  });
});

describe('work panel: closing', () => {
  it('Close shuts it and gives the focus back to its switch', async () => {
    const user = userEvent.setup();
    const store = createWorkPanelStore();
    render(<Stage store={store} tabs={['plan']} />);
    act(() => store.show('t1', 'plan'));
    await user.click(screen.getByRole('button', { name: en.workPanelClose }));
    expect(panelEl()).toHaveAttribute('data-open', 'false');
    expect(screen.getByRole('button', { name: 'switch' })).toHaveFocus();
  });

  it('Esc shuts it where it covers the screen, and takes the focus when it opens there', () => {
    win = fakeWindow(390);
    const store = createWorkPanelStore();
    render(<Stage store={store} tabs={['plan']} />);
    act(() => store.show('t1', 'plan'));
    const tab = screen.getByRole('tab', { name: NAMES.plan });
    expect(tab).toHaveFocus();
    fireEvent.keyDown(tab, { key: 'Escape' });
    expect(panelEl()).toHaveAttribute('data-open', 'false');
  });

  it('beside the chat, Esc is left alone', () => {
    const store = createWorkPanelStore();
    render(<Stage store={store} tabs={['plan']} />);
    act(() => store.show('t1', 'plan'));
    fireEvent.keyDown(screen.getByRole('tab', { name: NAMES.plan }), { key: 'Escape' });
    expect(panelEl()).toHaveAttribute('data-open', 'true');
  });
});

describe('WorkPanelSlot without a panel', () => {
  it('shows its content in place, so a chat on its own still has everything', () => {
    render(
      <WorkPanelSlot tab="files">
        <p>here</p>
      </WorkPanelSlot>,
    );
    expect(screen.getByText('here')).toBeVisible();
  });
});
