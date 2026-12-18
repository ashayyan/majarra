import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { I18nProvider, type Locale } from '../src/i18n';
import { createMockBridge, SAMPLE_ROUTINES, SAMPLE_THREADS, type MockBridgeOptions } from '../src/mockBridge';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';

/** P5-F4: routines wired into the shell: rail comets, the editor, the palette, the fired notices. */

async function renderShell(opts: { locale?: Locale; mock?: MockBridgeOptions } = {}) {
  const mock = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual', routines: SAMPLE_ROUTINES, ...opts.mock });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { ...mock, channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  const user = userEvent.setup();
  render(
    <I18nProvider locale={opts.locale ?? 'en'}>
      <App bridge={bridge} />
    </I18nProvider>,
  );
  const rail = screen.getByRole('navigation', { name: opts.locale === 'ar' ? 'المجرة' : 'Galaxy' });
  const calls = (channel: BridgeChannel) => invoke.mock.calls.filter(([c]) => c === channel).map(([, p]) => p);
  return { user, rail, calls, mock };
}

const routinesRegion = (rail: HTMLElement) =>
  within(rail).findByRole('region', { name: /^(Routines|المهام المجدولة)$/ });
const [MORNING, WEEKLY, SERVERS] = SAMPLE_ROUTINES as [
  (typeof SAMPLE_ROUTINES)[number],
  (typeof SAMPLE_ROUTINES)[number],
  (typeof SAMPLE_ROUTINES)[number],
];
const THREAD = SAMPLE_THREADS[0] as (typeof SAMPLE_THREADS)[number];

describe('routines in the rail', () => {
  it('Home counts only scheduled tasks whose latest run completed', async () => {
    await renderShell({ mock: { routines: [
      { ...MORNING, lastStatus: 'done' },
      { ...WEEKLY, lastStatus: 'error' },
      { ...SERVERS, lastStatus: 'running' },
    ] } });
    expect(await screen.findByText(en.homeScheduledCompleted.replace('{count}', '1'))).toBeInTheDocument();
  });

  it('lists routine.list routines as comets with target, next run, paused and failed markers', async () => {
    const { rail } = await renderShell();
    const region = await routinesRegion(rail);
    const morning = await within(region).findByRole('button', { name: `${MORNING.name}, routine: edit` });
    expect(morning.querySelector('.routine-mark')).not.toBeNull();
    const details = document.getElementById(morning.getAttribute('aria-describedby') ?? '');
    expect(details).toHaveTextContent('To: الباحث');
    expect(details).toHaveTextContent(/Next run: (in |today at |tomorrow at )/);

    const weekly = within(region).getByRole('button', { name: `${WEEKLY.name}, routine: edit` });
    expect(document.getElementById(weekly.getAttribute('aria-describedby') ?? '')).toHaveTextContent('Last run failed');
    expect(weekly.querySelector(".routine-last[data-tone='ember']")).not.toBeNull();

    const servers = within(region).getByRole('button', { name: `${SERVERS.name}, routine: edit` });
    expect(servers.closest('li')).toHaveAttribute('data-enabled', 'false');
    expect(document.getElementById(servers.getAttribute('aria-describedby') ?? '')).toHaveTextContent('Paused');
  });

  it('says so in both languages when there are none', async () => {
    const { rail } = await renderShell({ locale: 'ar', mock: { routines: [] } });
    const region = await routinesRegion(rail);
    expect(region).toHaveTextContent('لا مهام مجدولة بعد.');
    expect(within(region).getByRole('button', { name: ar.routineNew })).toBeInTheDocument();
    expect(screen.getByRole('main').querySelector('.home-completed')).toBeNull();
  });

  it('a row opens its editor', async () => {
    const { rail, user } = await renderShell();
    const region = await routinesRegion(rail);
    const row = await within(region).findByRole('button', { name: `${MORNING.name}, routine: edit` });
    await user.click(row);
    expect(screen.getByRole('dialog', { name: `Edit ${MORNING.name}` })).toBeInTheDocument();
    expect(row).toHaveAttribute('aria-expanded', 'true');
  });

  it('New routine creates one from a sentence; the rail re-reads and says so (Arabic)', async () => {
    const { rail, user, calls } = await renderShell({ locale: 'ar', mock: { routines: [] } });
    const region = await routinesRegion(rail);
    await user.click(await within(region).findByRole('button', { name: ar.routineNew }));
    const dialog = screen.getByRole('dialog', { name: 'أطلق مذنّبًا جديدًا' });
    await user.keyboard('ملخص المساء');
    await user.click(within(dialog).getByRole('radio', { name: 'الباحث' }));
    await user.type(within(dialog).getByRole('textbox', { name: 'الرسالة' }), 'لخّص يومي');
    await user.type(within(dialog).getByRole('textbox', { name: ar.routineScheduleLabel }), 'كل يوم الساعة 9 صباحًا');
    await waitFor(() => expect(within(dialog).getByText(ar.routineUnderstood)).toBeInTheDocument(), { timeout: 3000 });
    await user.click(within(dialog).getByRole('button', { name: 'أنشئ المهمة' }));
    expect(await within(region).findByRole('button', { name: 'ملخص المساء، مهمة مجدولة: تعديل' })).toBeInTheDocument();
    expect(within(region).getByRole('status')).toHaveTextContent('أطلقنا «ملخص المساء» مذنّبًا يدور في سمائك.');
    expect(calls('routine.create')).toEqual([
      expect.objectContaining({ name: 'ملخص المساء', prompt: 'لخّص يومي', schedule: { kind: 'cron', expr: '0 9 * * *' } }),
    ]);
    expect(calls('routine.list').length).toBeGreaterThanOrEqual(2);
  });

  it('the palette has New routine and each routine by name, in both languages', async () => {
    const { rail, user } = await renderShell();
    await within(await routinesRegion(rail)).findByRole('button', { name: `${WEEKLY.name}, routine: edit` });
    fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', ctrlKey: true });
    const input = within(screen.getByRole('dialog')).getByRole('combobox');
    await user.type(input, 'مهمة مجدولة جديدة');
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

  it('says why a routine was held back, in Arabic, and Dismiss clears it', async () => {
    const { rail, user, mock } = await renderShell({ locale: 'ar' });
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
    const notices = screen.getByRole('region', { name: 'تنبيهات المهام المجدولة' });
    expect(notices).toHaveTextContent('لم تعمل «');
    expect(notices).toHaveTextContent(ar.routineFiredCap);
    expect(within(notices).queryByRole('button', { name: /^افتح/ })).toBeNull();
    await user.click(within(notices).getByRole('button', { name: `أخفِ تنبيه ${WEEKLY.name}` }));
    expect(screen.queryByRole('region', { name: 'تنبيهات المهام المجدولة' })).toBeNull();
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

  it('a routine paused after site blocks says so, even with its notices off, in both languages', async () => {
    for (const locale of ['en', 'ar'] as const) {
      const { rail, mock } = await renderShell({ locale });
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
      const notices = screen.getByRole('region', { name: locale === 'ar' ? 'تنبيهات المهام المجدولة' : 'Routine notices' });
      expect(notices).toHaveTextContent(SERVERS.name);
      expect(notices).toHaveTextContent(locale === 'ar' ? ar.routineFiredSiteBlocked : 'paused');
      document.body.innerHTML = '';
    }
  });

  it('ignores malformed pushes', async () => {
    const { rail, mock } = await renderShell();
    await routinesRegion(rail);
    act(() => mock.emitRoutineFired({ routineId: MORNING.id, status: 'done' }));
    expect(screen.queryByRole('region', { name: 'Routine notices' })?.textContent ?? '').toBe('');
  });
});
