import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { createMockBridge, SAMPLE_ROUTINES, SAMPLE_THREADS, type MockBridgeOptions } from '../src/mockBridge';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import en from '../src/i18n/en.json';

/** P5-F4: routines wired into the shell: the sidebar's screen, the editor, the palette, the fired notices. */

async function renderShell(opts: { mock?: MockBridgeOptions } = {}) {
  const mock = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual', routines: SAMPLE_ROUTINES, ...opts.mock });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { ...mock, channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  const user = userEvent.setup();
  render(
    <App bridge={bridge} />,
  );
  const rail = screen.getByRole('navigation', { name: en.sideNav });
  const calls = (channel: BridgeChannel) => invoke.mock.calls.filter(([c]) => c === channel).map(([, p]) => p);
  return { user, rail, calls, mock };
}

/** The routines screen, opened from the sidebar once the app is up. */
const routinesRegion = async (rail: HTMLElement) => {
  await within(rail).findByRole('list', { name: en.threadsNav });
  fireEvent.click(within(rail).getByRole('button', { name: en.routinesNav }));
  return screen.findByRole('region', { name: en.routinesNav });
};
const [MORNING, WEEKLY, SERVERS] = SAMPLE_ROUTINES as [
  (typeof SAMPLE_ROUTINES)[number],
  (typeof SAMPLE_ROUTINES)[number],
  (typeof SAMPLE_ROUTINES)[number],
];
const THREAD = SAMPLE_THREADS[0] as (typeof SAMPLE_THREADS)[number];

describe('the routines screen', () => {
  it('lists routine.list routines with target, next run, paused and failed markers', async () => {
    const { rail } = await renderShell();
    const region = await routinesRegion(rail);
    const morning = await within(region).findByRole('button', { name: `${MORNING.name}, routine: edit` });
    expect(morning.querySelector('.routine-mark')).not.toBeNull();
    const details = document.getElementById(morning.getAttribute('aria-describedby') ?? '');
    expect(details).toHaveTextContent('Researcher');
    expect(details).toHaveTextContent(new RegExp(`${en.routineNextWord} (in |today at |tomorrow at )`));

    const weekly = within(region).getByRole('button', { name: `${WEEKLY.name}, routine: edit` });
    expect(document.getElementById(weekly.getAttribute('aria-describedby') ?? '')).toHaveTextContent('Last run failed');

    const servers = within(region).getByRole('button', { name: `${SERVERS.name}, routine: edit` });
    expect(servers).toHaveAttribute('data-enabled', 'false');
    expect(document.getElementById(servers.getAttribute('aria-describedby') ?? '')).toHaveTextContent('Paused');
  });

  it('says so when there are none', async () => {
    const { rail } = await renderShell({ mock: { routines: [] } });
    const region = await routinesRegion(rail);
    expect(region).toHaveTextContent(en.routinesEmpty);
    expect(within(region).getByRole('button', { name: en.routineNew })).toBeInTheDocument();
  });

  it('a row opens its editor', async () => {
    const { rail, user } = await renderShell();
    const region = await routinesRegion(rail);
    const row = await within(region).findByRole('button', { name: `${MORNING.name}, routine: edit` });
    await user.click(row);
    expect(screen.getByRole('dialog', { name: `Edit ${MORNING.name}` })).toBeInTheDocument();
    expect(row).toHaveAttribute('aria-expanded', 'true');
  });

  it('New routine creates one from a sentence; the screen re-reads and says so', async () => {
    const { rail, user, calls } = await renderShell({ mock: { routines: [] } });
    const region = await routinesRegion(rail);
    await user.click(await within(region).findByRole('button', { name: en.routineNew }));
    const dialog = screen.getByRole('dialog', { name: en.routineEditorNew });
    // Pasted, not typed a key at a time: the whole app draws again on each one.
    await user.click(within(dialog).getByRole('textbox', { name: 'Name' }));
    await user.paste('Evening summary');
    await user.click(within(dialog).getByRole('radio', { name: 'Researcher' }));
    await user.click(within(dialog).getByRole('textbox', { name: 'The message' }));
    await user.paste('Summarise my day');
    await user.type(within(dialog).getByRole('textbox', { name: en.routineScheduleLabel }), 'every day at 9am');
    await waitFor(() => expect(within(dialog).getByText(en.routineUnderstood)).toBeInTheDocument(), { timeout: 3000 });
    await user.click(within(dialog).getByRole('button', { name: 'Create routine' }));
    expect(await within(region).findByRole('button', { name: en.routineRowLabel.replace('{name}', 'Evening summary') })).toBeInTheDocument();
    expect(within(region).getByRole('status')).toHaveTextContent(en.routineCreated.replace('{name}', 'Evening summary'));
    expect(calls('routine.create')).toEqual([
      expect.objectContaining({ name: 'Evening summary', prompt: 'Summarise my day', schedule: { kind: 'cron', expr: '0 9 * * *' } }),
    ]);
    expect(calls('routine.list').length).toBeGreaterThanOrEqual(2);
  });

  it('the palette has New routine and each routine by name', async () => {
    const { rail, user } = await renderShell();
    await within(await routinesRegion(rail)).findByRole('button', { name: `${WEEKLY.name}, routine: edit` });
    fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', ctrlKey: true });
    const input = within(screen.getByRole('dialog')).getByRole('combobox');
    await user.type(input, 'New routine');
    expect(within(screen.getByRole('listbox')).getAllByRole('option')[0]).toHaveTextContent('New routine');
    await user.clear(input);
    await user.type(input, WEEKLY.name);
    const group = within(screen.getByRole('group', { name: 'Routines' })).getAllByRole('option');
    expect(group.map((o) => o.textContent)).toEqual([`Edit ${WEEKLY.name}`]);
    await user.keyboard('{Enter}');
    expect(screen.getByRole('dialog', { name: `Edit ${WEEKLY.name}` })).toBeInTheDocument();
  });
});

describe('routine.fired notices (AC10)', () => {
  it('says a routine ran and Open shows the chat it used', async () => {
    const { rail, user, mock } = await renderShell();
    await within(await routinesRegion(rail)).findByRole('button', { name: `${MORNING.name}, routine: edit` });
    act(() =>
      mock.emitRoutineFired({
        routineId: MORNING.id,
        name: MORNING.name,
        trigger: 'schedule',
        status: 'done',
        threadId: THREAD.id,
        runId: null,
        at: new Date().toISOString(),
      }),
    );
    const notices = screen.getByRole('region', { name: 'Routine notices' });
    expect(notices).toHaveTextContent(`${MORNING.name} ran.`);
    await user.click(within(notices).getByRole('button', { name: `Open ${MORNING.name}` }));
    expect(within(screen.getByRole('main')).getByRole('heading', { level: 2 })).toHaveTextContent(THREAD.title);
    expect(screen.queryByRole('button', { name: `Open ${MORNING.name}` })).toBeNull();
  });

  it('says why a routine was held back, and Dismiss clears it', async () => {
    const { rail, user, mock } = await renderShell({});
    await routinesRegion(rail);
    act(() =>
      mock.emitRoutineFired({
        routineId: WEEKLY.id,
        name: WEEKLY.name,
        trigger: 'schedule',
        status: 'refused',
        threadId: null,
        runId: null,
        code: 'ROUTINE_CAP_REACHED',
        at: new Date().toISOString(),
      }),
    );
    const notices = screen.getByRole('region', { name: 'Routine notices' });
    expect(notices).toHaveTextContent(en.routineFiredRefused.replace('{name}', WEEKLY.name));
    expect(notices).toHaveTextContent(en.routineFiredCap);
    expect(within(notices).queryByRole('button', { name: /^Open/ })).toBeNull();
    await user.click(within(notices).getByRole('button', { name: en.routineFiredDismissLabel.replace('{name}', WEEKLY.name) }));
    expect(screen.queryByRole('region', { name: 'Routine notices' })).toBeNull();
  });

  it("says a scheduled time was held back because the bot's tool can't run on a schedule (P3-B9)", async () => {
    const { rail, mock } = await renderShell();
    await routinesRegion(rail);
    act(() =>
      mock.emitRoutineFired({
        routineId: WEEKLY.id,
        name: WEEKLY.name,
        trigger: 'schedule',
        status: 'refused',
        threadId: null,
        runId: null,
        code: 'ENGINE_NOT_UNATTENDED',
        at: new Date().toISOString(),
      }),
    );
    expect(screen.getByRole('region', { name: 'Routine notices' })).toHaveTextContent("can't run on a schedule yet. Run now still works.");
  });

  it('a routine with its notices off says nothing when it runs, but still says when it fails or is stopped', async () => {
    expect(SERVERS.notify).toBe(false);
    const { rail, mock } = await renderShell();
    await routinesRegion(rail);
    const fired = { routineId: SERVERS.id, name: SERVERS.name, trigger: 'schedule', threadId: null, runId: null, at: new Date().toISOString() };
    act(() => mock.emitRoutineFired({ ...fired, status: 'running' }));
    act(() => mock.emitRoutineFired({ ...fired, status: 'done' }));
    expect(screen.queryByRole('region', { name: 'Routine notices' })).toBeNull();
    act(() => mock.emitRoutineFired({ ...fired, status: 'error' }));
    expect(screen.getByRole('region', { name: 'Routine notices' })).toHaveTextContent(SERVERS.name);
    // A daily cap that stops it mid-run comes as cancelled.
    act(() => mock.emitRoutineFired({ ...fired, status: 'cancelled' }));
    expect(screen.getByRole('region', { name: 'Routine notices' })).toHaveTextContent(SERVERS.name);
    expect(document.querySelector('.routine-notice')).toHaveAttribute('data-status', 'cancelled');
  });

  it('a routine paused after site blocks says so, even with its notices off', async () => {
    const { rail, mock } = await renderShell({});
    await routinesRegion(rail);
    act(() =>
      mock.emitRoutineFired({
        routineId: SERVERS.id,
        name: SERVERS.name,
        trigger: 'schedule',
        status: 'done',
        threadId: THREAD.id,
        runId: 'run-1',
        code: 'SITE_BLOCKED_PAUSED',
        at: new Date().toISOString(),
      }),
    );
    const notices = screen.getByRole('region', { name: 'Routine notices' });
    expect(notices).toHaveTextContent(SERVERS.name);
    expect(notices).toHaveTextContent('paused');
    document.body.innerHTML = '';
  });

  it('ignores malformed pushes', async () => {
    const { rail, mock } = await renderShell();
    await routinesRegion(rail);
    act(() => mock.emitRoutineFired({ routineId: MORNING.id, status: 'done' }));
    expect(screen.queryByRole('region', { name: 'Routine notices' })?.textContent ?? '').toBe('');
  });
});
