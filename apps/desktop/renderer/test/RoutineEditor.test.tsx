import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import {
  RoutineEditor,
  routineCapOf,
  routineDraftFor,
  routinePatch,
  routineProblems,
  scheduleAskKey,
  scheduleAskOf,
  scheduleOf,
  settleRoutineCap,
  type ParseState,
  type RoutineEditorDone,
  type RoutineStart,
} from '../src/routines/RoutineEditor';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_ROOMS, SAMPLE_ROUTINES, type MockBridgeOptions } from '../src/mockBridge';
import type { BotSummary, BridgeChannel, MajarraBridge, RoutineSummary } from '../src/bridge';
import { clockWords, withClock } from '../src/i18n/clock';
import en from '../src/i18n/en.json';

const [GENERAL, RESEARCHER] = SAMPLE_BOTS.map((b) => b.id) as [string, string, string];
const STARTER = SAMPLE_ROOMS[0]?.id ?? '';
const MORNING = SAMPLE_ROUTINES[0] as RoutineSummary;
/** The same bots with the first one on a key: only then is there money to cap. */
const KEYED: readonly BotSummary[] = SAMPLE_BOTS.map((b, i) => (i === 0 ? { ...b, engine: 'openai' as const } : b));

// Friday 11 December 2026, 08:00 on the computer's clock.
const NOW = new Date(2026, 11, 11, 8, 0).getTime();

function Harness(props: {
  bridge: MajarraBridge;
  routine: RoutineSummary | null;
  bots: readonly BotSummary[];
  onDone: (d: RoutineEditorDone) => void;
  start?: RoutineStart;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        opener
      </button>
      {open && (
        <RoutineEditor
          bridge={props.bridge}
          routine={props.routine}
          bots={props.bots}
          rooms={SAMPLE_ROOMS}
          onDone={props.onDone}
          onClose={() => setOpen(false)}
          now={() => NOW}
          {...(props.start ? { start: props.start } : {})}
        />
      )}
    </>
  );
}

async function openEditor(opts: { routine?: RoutineSummary | null; mock?: MockBridgeOptions; start?: RoutineStart; bots?: readonly BotSummary[] } = {}) {
  const mock = createMockBridge({ routines: SAMPLE_ROUTINES, reply: 'manual', scheduleNow: () => NOW, ...opts.mock });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  const onDone = vi.fn<(d: RoutineEditorDone) => void>();
  const user = userEvent.setup();
  render(
    <Harness
      bridge={bridge}
      routine={opts.routine ?? null}
      bots={opts.bots ?? SAMPLE_BOTS}
      onDone={onDone}
      {...(opts.start ? { start: opts.start } : {})}
    />,
  );
  await user.click(screen.getByRole('button', { name: 'opener' }));
  const dialog = screen.getByRole('dialog');
  const calls = (channel: BridgeChannel) => invoke.mock.calls.filter(([c]) => c === channel).map(([, p]) => p);
  return { user, dialog, onDone, calls, mock };
}

/** The key of the ask a draft with these words makes (zone and week as routineDraftFor's). */
const SENTENCE_KEY = (text: string, draft = routineDraftFor(null, 'Asia/Riyadh')) => scheduleAskKey(scheduleAskOf({ ...draft, sentence: text }, null));
const OK_PARSE = (text: string, schedule: RoutineSummary['schedule'] = { kind: 'cron', expr: '0 9 * * *' }): ParseState => ({
  status: 'ok',
  key: SENTENCE_KEY(text),
  parsed: { schedule, echo: 'Every day at 9:00 AM', nextRuns: [] },
});
const PREVIEW_KEY = (draft: ReturnType<typeof routineDraftFor>) => scheduleAskKey(scheduleAskOf(draft, null));
const TARGETS = new Set([`bot:${GENERAL}`, `room:${STARTER}`]);

describe('routine draft rules', () => {
  it('needs a name, a live target, a message and a schedule main understood', () => {
    const draft = routineDraftFor(null, 'Asia/Riyadh');
    expect(routineProblems(draft, { status: 'idle' }, null, TARGETS)).toEqual({
      name: 'nameBlank',
      target: 'noTarget',
      prompt: 'promptBlank',
      schedule: 'scheduleMissing',
    });
    const full = { ...draft, name: 'Morning', target: `bot:${GENERAL}`, prompt: 'hi', sentence: 'every day at 9' };
    expect(routineProblems(full, OK_PARSE('every day at 9'), null, TARGETS)).toEqual({});
    // An answer for other words does not count; a pending read is not a schedule yet.
    expect(routineProblems(full, OK_PARSE('every day at 8'), null, TARGETS)).toEqual({ schedule: 'scheduleMissing' });
    expect(routineProblems(full, { status: 'error', key: SENTENCE_KEY('every day at 9'), code: 'SCHEDULE_NOT_UNDERSTOOD' }, null, TARGETS)).toEqual({
      schedule: 'scheduleNotUnderstood',
    });
    expect(routineProblems(full, { status: 'error', key: SENTENCE_KEY('every day at 9'), code: 'SCHEDULE_OUT_OF_RANGE' }, null, TARGETS)).toEqual({
      schedule: 'scheduleOutOfRange',
    });
    expect(routineProblems({ ...full, target: 'bot:gone' }, OK_PARSE('every day at 9'), null, TARGETS)).toEqual({ target: 'noTarget' });
    expect(routineProblems({ ...full, name: 'a‮b' }, OK_PARSE('every day at 9'), null, TARGETS)).toEqual({ name: 'nameUnsafe' });
  });

  it('a stored routine keeps its schedule while the sentence is empty; a cron or an interval is written directly', () => {
    const draft = routineDraftFor(MORNING);
    expect(draft).toMatchObject({ name: MORNING.name, target: `bot:${RESEARCHER}`, cron: '0 9 * * *', noCap: false, cap: '0.5', mode: 'sentence', sentence: '' });
    expect(scheduleOf(draft, { status: 'idle' }, MORNING.schedule)).toEqual({ schedule: MORNING.schedule });
    // Main judges a cron or an interval: one counts once main has answered for exactly it.
    const cron = { ...draft, mode: 'cron' as const, cron: ' 30  7 * * 0-4 ' };
    expect(scheduleAskOf(cron, null)).toEqual({ kind: 'preview', schedule: { kind: 'cron', expr: '30 7 * * 0-4' }, timezone: draft.timezone });
    expect(scheduleOf(cron, { status: 'pending', key: PREVIEW_KEY(cron) }, null)).toEqual({ problem: 'scheduleMissing' });
    const tidied = { kind: 'cron' as const, expr: '30 7 * * 0-4' };
    const answered: ParseState = { status: 'ok', key: PREVIEW_KEY(cron), parsed: { schedule: tidied, echo: '', nextRuns: [] } };
    expect(scheduleOf(cron, answered, null)).toEqual({ schedule: tidied });
    const bad = { ...draft, mode: 'cron' as const, cron: '0 25 * * *' };
    expect(scheduleOf(bad, { status: 'error', key: PREVIEW_KEY(bad), code: 'SCHEDULE_NOT_UNDERSTOOD' }, null)).toEqual({ problem: 'cronInvalid' });
    expect(scheduleOf({ ...draft, mode: 'cron', cron: '  ' }, { status: 'idle' }, null)).toEqual({ problem: 'cronInvalid' });
    const minutes = { ...draft, mode: 'interval' as const, minutes: '45' };
    expect(scheduleAskOf(minutes, null)).toEqual({ kind: 'preview', schedule: { kind: 'interval', minutes: 45 }, timezone: draft.timezone });
    expect(scheduleOf({ ...draft, mode: 'interval', minutes: '3' }, { status: 'idle' }, null)).toEqual({ problem: 'minutesInvalid' });
    // P12-S6: an event, its name tidied; a name that isn't one asks nothing.
    const event = { ...draft, mode: 'event' as const, eventSource: 'slack' as const, eventName: ' New-Order ' };
    expect(scheduleAskOf(event, null)).toEqual({ kind: 'preview', schedule: { kind: 'event', source: 'slack', name: 'new-order' }, timezone: draft.timezone });
    expect(scheduleOf({ ...event, eventName: 'two words' }, { status: 'idle' }, null)).toEqual({ problem: 'eventInvalid' });
    const stored = routineDraftFor({ ...MORNING, schedule: { kind: 'event', source: 'github', name: 'deploy' } });
    expect(stored).toMatchObject({ mode: 'event', eventSource: 'github', eventName: 'deploy' });
  });

  it('the daily cap is the room editor’s: none, or 0 to 1000', () => {
    const d = routineDraftFor(null);
    expect(routineCapOf({ ...d, noCap: true, cap: 'junk' })).toBeNull();
    expect(routineCapOf({ ...d, noCap: false, cap: '2.5' })).toBe(2.5);
    expect(routineCapOf({ ...d, noCap: false, cap: '1000.01' })).toBeUndefined();
  });

  it('a half-typed cap is dropped once nothing it wakes spends money', () => {
    const d = { ...routineDraftFor(null), noCap: false, cap: 'lots' };
    expect(settleRoutineCap(d, false)).toMatchObject({ noCap: true, cap: '' });
    expect(settleRoutineCap(d, true)).toEqual(d);
  });

  it('patches only what changed; a new target replaces the old one', () => {
    const draft = routineDraftFor(MORNING);
    expect(routinePatch(MORNING, draft, MORNING.schedule)).toBeNull();
    expect(routinePatch(MORNING, { ...draft, notify: false }, MORNING.schedule)).toEqual({ notify: false });
    expect(routinePatch(MORNING, { ...draft, enabled: false, target: `room:${STARTER}`, noCap: true }, { kind: 'interval', minutes: 60 })).toEqual({
      enabled: false,
      roomId: STARTER,
      capDaily: null,
      schedule: { kind: 'interval', minutes: 60 },
    });
  });
});

describe('RoutineEditor', () => {
  it('reads the sentence live and tells it back with the next 3 runs', async () => {
    const { user, dialog, calls } = await openEditor();
    // The page starts from the one sentence.
    expect(within(dialog).getByRole('textbox', { name: 'When it runs' })).toHaveFocus();
    await user.keyboard('every day at 9am');
    expect(within(dialog).getByText('Reading the time…')).toBeInTheDocument();
    const echo = await within(dialog).findByText(`Every day at ${clockWords(9, 0)}`, {}, { timeout: 2000 });
    expect(echo.closest('[role="status"]')).toHaveTextContent(`Understood: Every day at ${clockWords(9, 0)}`);
    const runs = within(dialog).getByRole('list');
    expect(within(runs).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['today', 'tomorrow', 'Sunday'].map((day) => `${day} at ${clockWords(9, 0)}`));
    // Debounced: one question for the whole sentence.
    expect(calls('routine.parseSchedule')).toEqual([{ text: 'every day at 9am', timezone: expect.any(String), workWeek: 'sun_thu' }]);
  });

  it('says which days are the work days right under the answer, only when the sentence names them', async () => {
    const { user, dialog, calls } = await openEditor();
    const days = () => within(dialog).queryByRole('group', { name: en.routineWorkWeekLabel });
    const box = within(dialog).getByRole('textbox', { name: en.routineScheduleLabel });
    await user.click(box);
    await user.paste('every day at 9am');
    expect(days()).toBeNull();
    await user.clear(box);
    await user.paste('every weekday at 8pm');
    const choice = days() as HTMLElement;
    expect(choice.closest('details')).toBeNull();
    await within(dialog).findByText(withClock('Every workday (Sunday to Thursday) at 8:00 PM'), {}, { timeout: 2000 });
    const monday = within(choice).getByRole('radio', { name: en.routineWorkWeekMonFri });
    await user.click(monday);
    // The choice stays, with the focus on it, while main reads the sentence again.
    expect(monday).toHaveFocus();
    await within(dialog).findByText(withClock('Every weekday (Monday to Friday) at 8:00 PM'), {}, { timeout: 2000 });
    expect(calls('routine.parseSchedule').at(-1)).toMatchObject({ workWeek: 'mon_fri' });
  });

  it('a time in another zone is said on both clocks', async () => {
    const { user, dialog } = await openEditor();
    await user.click(within(dialog).getByRole('textbox', { name: en.routineScheduleLabel }));
    await user.paste('every day at 9am');
    await user.click(within(dialog).getByText(en.routineTimeAnother));
    await user.selectOptions(within(dialog).getByRole('combobox', { name: en.routineZoneLabel }), 'Asia/Riyadh');
    await within(dialog).findByText(`Every day at ${clockWords(9, 0)}, Riyadh time`, {}, { timeout: 2000 });
    expect(within(dialog).getByText(en.routineNextRunsHere)).toBeInTheDocument();
    for (const run of within(dialog).getAllByRole('listitem')) expect(run.textContent).toContain(`(${clockWords(9, 0)} in Riyadh)`);
  });

  it('an error stands right under its field, before the hint', async () => {
    const { user, dialog } = await openEditor();
    await user.click(within(dialog).getByRole('button', { name: en.routineCreate }));
    const box = within(dialog).getByRole('textbox', { name: en.routineScheduleLabel });
    await waitFor(() => expect(box).toHaveAttribute('aria-invalid', 'true'));
    expect(box.nextElementSibling).toHaveTextContent(en.routineScheduleMissing);
    expect(box).toHaveAccessibleDescription(expect.stringContaining(`${en.routineScheduleMissing} ${en.routineScheduleHint}`));
    expect(within(dialog).getByRole('radio', { name: 'General' })).toHaveAttribute('aria-invalid', 'true');
  });

  it('a bot on OpenCode has no cap to set, and says where its spending is limited', async () => {
    const { dialog } = await openEditor({ routine: MORNING, bots: SAMPLE_BOTS.map((b) => ({ ...b, engine: 'opencode' as const })) });
    expect(within(dialog).queryByRole('group', { name: en.routineCapLabel })).toBeNull();
    expect(within(dialog).getByText(en.openCodeSpending)).toBeInTheDocument();
  });

  it('the honest line names the Settings switch that keeps routines going with the window closed', () => {
    expect(en.routineHonest).toContain(en.backgroundKeepWorking);
    expect(en.routineHonest).toContain(en.settingsTitle);
  });

  it('a sentence not understood offers 3 examples to pick', async () => {
    const label = 'When it runs';
    const group = 'Examples you can pick';
    const examples = ['every day at 9am', 'every weekday at 7pm', 'every 2 hours'] as const;
    const echo = 'Every 2 hours';
    const { user, dialog } = await openEditor({});
    const box = within(dialog).getByRole('textbox', { name: label });
    // Offered before the first word too, then gone while main reads what was typed.
    expect(within(dialog).getByRole('group', { name: group })).toBeInTheDocument();
    await user.type(box, 'whenever');
    expect(within(dialog).queryByRole('group', { name: group })).toBeNull();
    const picks = await within(dialog).findByRole('group', { name: group }, { timeout: 2000 });
    expect(box).toHaveAttribute('aria-invalid', 'true');
    expect(within(picks).getAllByRole('button').map((b) => b.textContent)).toEqual([...examples]);
    await user.click(within(picks).getByRole('button', { name: examples[2] }));
    expect(box).toHaveValue(examples[2]);
    expect(await within(dialog).findByText(echo, {}, { timeout: 2000 })).toBeInTheDocument();
    expect(within(dialog).queryByRole('group', { name: group })).toBeNull();
  });

  it('says why an understood time cannot run', async () => {
    const { user, dialog } = await openEditor();
    await user.type(within(dialog).getByRole('textbox', { name: 'When it runs' }), 'every 2 minutes');
    expect(await within(dialog).findByText(/I understood it, but it can't run/, {}, { timeout: 2000 })).toBeInTheDocument();
  });

  it('creates with every field, the folds included', async () => {
    const { user, dialog, calls, onDone } = await openEditor({ bots: KEYED });
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Morning summary');
    await user.click(within(dialog).getByRole('radio', { name: 'General' }));
    // This test walks every field, so it pastes the two long texts: typing them a key at a time
    // pushed it past the 5 s limit on the slower Windows runner, so it also gets a longer limit.
    // The typing path has its own tests above.
    await user.click(within(dialog).getByRole('textbox', { name: 'The message' }));
    await user.paste('Summarise the news');
    await user.click(within(dialog).getByRole('textbox', { name: 'When it runs' }));
    await user.paste('every weekday at 7pm');
    await within(dialog).findByText(withClock('Every workday (Sunday to Thursday) at 7:00 PM'), {}, { timeout: 2000 });

    await user.click(within(dialog).getByText(en.routineTimeAnother));
    const more = within(dialog).getByText(en.botMoreOptions);
    expect(more.closest('details')).not.toHaveAttribute('open');
    await user.click(more);
    expect(more.closest('details')).toHaveAttribute('open');
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Time zone' }), 'Asia/Riyadh');
    await user.click(within(dialog).getByRole('radio', { name: /^Skip it/ }));
    expect(within(dialog).getByText(/If a time passes while it's off, it's skipped until the next one\./)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('radio', { name: /^A new chat each time/ }));
    await user.click(within(dialog).getByRole('radio', { name: 'Daily cap' }));
    expect(within(dialog).getByRole('textbox', { name: 'US dollars a day' })).toHaveFocus();
    await user.keyboard('2.5');
    const notify = within(dialog).getByRole('switch', { name: /^Tell me when it runs/ });
    expect(notify).toBeChecked();
    await user.click(notify);
    expect(within(dialog).getByText(en.routineNotifyOff)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Create routine' }));

    await waitFor(() => expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ kind: 'created' })));
    expect(calls('routine.create')).toEqual([
      {
        name: 'Morning summary',
        botId: GENERAL,
        prompt: 'Summarise the news',
        schedule: { kind: 'cron', expr: '0 19 * * 0-4' },
        timezone: 'Asia/Riyadh',
        enabled: true,
        notify: false,
        catchUp: 'skip',
        threadMode: 'new',
        capDaily: 2.5,
      },
    ]);
  }, 15_000);

  it('P12-S7: starts from a tried recording, and is kept only when the person picks a time and creates it', async () => {
    const prompt = "Follow these steps I recorded.\n\n1. Open https://shop.example.com/orders.";
    const { user, dialog, calls, onDone } = await openEditor({ start: { name: 'reorder-coffee-beans', prompt, botId: GENERAL } });
    expect(within(dialog).getByRole('textbox', { name: /^Name/ })).toHaveValue('reorder-coffee-beans');
    expect(within(dialog).getByRole('textbox', { name: 'The message' })).toHaveValue(prompt);
    expect(within(dialog).getByRole('radio', { name: 'General' })).toBeChecked();
    expect(calls('routine.create')).toEqual([]);
    await user.type(within(dialog).getByRole('textbox', { name: 'When it runs' }), 'every weekday at 7pm');
    await within(dialog).findByText(withClock('Every workday (Sunday to Thursday) at 7:00 PM'), {}, { timeout: 2000 });
    await user.click(within(dialog).getByRole('button', { name: 'Create routine' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ kind: 'created' })));
    expect(calls('routine.create')).toEqual([expect.objectContaining({ name: 'reorder-coffee-beans', botId: GENERAL, prompt })]);
  });

  it('refuses a broken draft without a call, focusing the first problem; a bad cap opens its fold', async () => {
    const { user, dialog, calls } = await openEditor({ bots: KEYED });
    await user.click(within(dialog).getByRole('button', { name: 'Create routine' }));
    expect(within(dialog).getByText('Give the routine a name first.')).toBeInTheDocument();
    expect(within(dialog).getByText('Pick a bot or a room for the routine to send to.')).toBeInTheDocument();
    expect(within(dialog).getByText('Write the message it sends each time.')).toBeInTheDocument();
    expect(within(dialog).getByText('Write when it runs, in one sentence.')).toBeInTheDocument();
    expect(within(dialog).getByRole('textbox', { name: 'When it runs' })).toHaveFocus();

    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Report');
    await user.click(within(dialog).getByRole('radio', { name: 'Starter team' }));
    await user.type(within(dialog).getByRole('textbox', { name: 'The message' }), 'Status?');
    await user.type(within(dialog).getByRole('textbox', { name: 'When it runs' }), 'every 30 minutes');
    await user.click(within(dialog).getByText(en.botMoreOptions));
    await user.click(within(dialog).getByRole('radio', { name: 'Daily cap' }));
    await user.keyboard('lots');
    await user.click(within(dialog).getByText(en.botMoreOptions));
    await user.click(within(dialog).getByRole('button', { name: 'Create routine' }));
    await waitFor(() => expect(within(dialog).getByRole('textbox', { name: 'US dollars a day' })).toHaveFocus());
    expect(within(dialog).getByText('Write an amount from 0 to 1000, like 2 or 2.5.')).toBeInTheDocument();
    expect(calls('routine.create')).toEqual([]);
  });

  it('a cron or an interval directly, told back in words', async () => {
    const { user, dialog } = await openEditor();
    await user.click(within(dialog).getByText(en.routineTimeAnother));
    await user.click(within(dialog).getByRole('radio', { name: en.routineModeCron }));
    const cron = within(dialog).getByRole('textbox', { name: 'Cron (5 fields)' });
    expect(cron).toHaveFocus();
    expect(within(dialog).queryByRole('textbox', { name: 'When it runs' })).toBeNull();
    await user.type(cron, '30 7 * * 0-4');
    // Main reads it once typing rests, and tells it back.
    expect(await within(dialog).findByText(`Every workday (Sunday to Thursday) at ${clockWords(7, 30)}`)).toBeInTheDocument();
    await user.clear(cron);
    await user.type(cron, '0 25 * * *');
    await user.click(within(dialog).getByRole('button', { name: 'Create routine' }));
    expect(await within(dialog).findByText("That's not a valid cron. Write 5 fields, like 0 9 * * *.")).toBeInTheDocument();

    await user.click(within(dialog).getByRole('radio', { name: 'Every few minutes' }));
    const minutes = within(dialog).getByRole('textbox', { name: 'Every how many minutes' });
    await user.type(minutes, '45');
    expect(await within(dialog).findByText('Every 45 minutes')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Write it as a sentence instead' }));
    expect(within(dialog).getByRole('textbox', { name: 'When it runs' })).toHaveFocus();
  });

  it('a routine that starts when an event comes in (P12-S6)', async () => {
    const { user, dialog, calls } = await openEditor();
    await user.click(within(dialog).getByText(en.routineTimeAnother));
    await user.click(within(dialog).getByRole('radio', { name: 'When an event comes in' }));
    expect(within(dialog).getByRole('combobox', { name: 'Where the event comes from' })).toHaveFocus();
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Where the event comes from' }), 'github');
    await user.type(within(dialog).getByRole('textbox', { name: 'Event name' }), 'Deploy-Done');
    expect(await within(dialog).findByText('Each time GitHub sends the "deploy-done" event')).toBeInTheDocument();
    expect(calls('routine.previewSchedule').at(-1)).toMatchObject({ schedule: { kind: 'event', source: 'github', name: 'deploy-done' } });
  });

  it('edits: an empty sentence keeps the time, only changes are sent; paused; run now; delete asks first', async () => {
    const { user, dialog, calls, onDone } = await openEditor({ routine: MORNING });
    expect(within(dialog).getByRole('heading', { name: `Edit ${MORNING.name}` })).toBeInTheDocument();
    expect(within(dialog).getByText(`Every day at ${clockWords(9, 0)}`, { exact: false })).toBeInTheDocument();
    expect(within(dialog).getByText('Leave it empty to keep the current time, or write a new sentence.')).toBeInTheDocument();
    const on = within(dialog).getByRole('switch', { name: /^On/ });
    expect(on).toBeChecked();

    await user.click(within(dialog).getByRole('button', { name: 'Run now' }));
    expect(await within(dialog).findByText(/^Started\./)).toBeInTheDocument();
    expect(calls('routine.runNow')).toEqual([{ routineId: MORNING.id }]);

    await user.click(on);
    expect(within(dialog).getByText('Paused')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ kind: 'saved' })));
    expect(calls('routine.update')).toEqual([{ routineId: MORNING.id, enabled: false }]);
  });

  it('a cap shows only when a bot it wakes runs on a key; one from before is kept on a plan and can go', async () => {
    const { user, dialog, calls } = await openEditor({ routine: MORNING, bots: KEYED });
    const cap = () => within(dialog).queryByRole('group', { name: en.routineCapLabel });
    expect(within(dialog).getByText(en.routineCapKept.replace('{amount}', '0.50'))).toBeInTheDocument();
    expect(cap()).toBeNull();
    // General runs on a key, so its cap is a field again; a room counts through its bots.
    await user.click(within(dialog).getByRole('radio', { name: 'General' }));
    expect(cap()).not.toBeNull();
    expect(within(dialog).queryByText(en.routineCapKept.replace('{amount}', '0.50'))).toBeNull();
    await user.click(within(dialog).getByRole('radio', { name: 'Starter team' }));
    expect(cap()).not.toBeNull();
    await user.click(within(dialog).getByRole('radio', { name: 'Researcher' }));
    await user.click(within(dialog).getByRole('button', { name: en.botCapRemove }));
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(calls('routine.update')).toEqual([{ routineId: MORNING.id, capDaily: null }]));
  });

  it('a routine that starts on an event opens with the event in sight', async () => {
    const event: RoutineSummary = { ...MORNING, schedule: { kind: 'event', source: 'github', name: 'deploy-done' } };
    const { dialog } = await openEditor({ routine: event, mock: { routines: [event] } });
    expect(within(dialog).getByRole('combobox', { name: en.routineEventSourceLabel })).toHaveFocus();
    expect(within(dialog).getByRole('textbox', { name: en.routineEventNameLabel }).closest('details')).toHaveAttribute('open');
  });

  it('with no bot or room it says to add one first, and cannot be created', async () => {
    const mock = createMockBridge({ routines: [] });
    render(<RoutineEditor bridge={mock} routine={null} bots={[]} rooms={[]} onDone={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByText(en.routineNeedsTarget)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.roomAddBot })).toBeNull();
    expect(screen.getByRole('button', { name: en.routineCreate })).toHaveAttribute('aria-disabled', 'true');
  });

  it('with no bot or room it leads to the first bot', async () => {
    const onAddBot = vi.fn();
    const onClose = vi.fn();
    render(<RoutineEditor bridge={createMockBridge({ routines: [] })} routine={null} bots={[]} rooms={[]} onDone={vi.fn()} onClose={onClose} onAddBot={onAddBot} />);
    await userEvent.setup().click(screen.getByRole('button', { name: en.roomAddBot }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onAddBot).toHaveBeenCalledOnce();
  });

  it('delete asks first; Keep it backs out, Delete it deletes', async () => {
    const { user, dialog, calls, onDone } = await openEditor({ routine: MORNING });
    await user.click(within(dialog).getByRole('button', { name: 'Delete routine' }));
    expect(within(dialog).getByRole('group', { name: en.routineDeleteTitle.replace('{name}', MORNING.name) })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: en.routineDeleteKeep })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(within(dialog).getByRole('button', { name: 'Delete routine' })).toHaveFocus();
    await user.click(within(dialog).getByRole('button', { name: 'Delete routine' }));
    await user.click(within(dialog).getByRole('button', { name: 'Delete it' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith({ kind: 'deleted', routine: MORNING }));
    expect(calls('routine.delete')).toEqual([{ routineId: MORNING.id }]);
  });

  it('Run now says a busy or capped routine in words', async () => {
    const { user, dialog } = await openEditor({ routine: MORNING, mock: { fail: { 'routine.runNow': 'ROUTINE_CAP_REACHED' } } });
    await user.click(within(dialog).getByRole('button', { name: 'Run now' }));
    expect(await within(dialog).findByText(/The routine reached its daily cap, so it didn't run\./)).toBeInTheDocument();
  });

  it('ROUTINE_LIMIT keeps the form and says what to do', async () => {
    const { user, dialog } = await openEditor({ mock: { fail: { 'routine.create': 'ROUTINE_LIMIT' } } });
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'One more');
    await user.click(within(dialog).getByRole('radio', { name: 'General' }));
    await user.type(within(dialog).getByRole('textbox', { name: 'The message' }), 'hi');
    await user.type(within(dialog).getByRole('textbox', { name: 'When it runs' }), 'every hour');
    await user.click(within(dialog).getByRole('button', { name: 'Create routine' }));
    expect(await within(dialog).findByText(/already has 50 routines, which is the limit\./)).toBeInTheDocument();
    expect(within(dialog).getByRole('textbox', { name: 'Name' })).toHaveValue('One more');
  });
});
