import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BotSummary, BridgeChannel, MajarraBridge } from '../src/bridge';
import { endHeld } from '../src/keymap/escapeOrder';
import { appCommands } from '../src/palette/appCommands';
import { filterCommands } from '../src/palette/fuzzy';
import { MORE_PLACES } from '../src/shell/sidePlaces';
import { createMockBridge, SAMPLE_BOTS } from '../src/mockBridge';
import { TeamLine } from '../src/teams/TeamLine';
import { TeamScreen } from '../src/teams/TeamScreen';
import { estimateText } from '../src/teams/TeamRuns';
import { draftOf, effortLevels, newRole, parseCap, readRun, readTeam, rolesOf, settled, teamProblems, withEngine, withKind, type TeamRoleDraft } from '../src/teams/model';
import { teamFrom } from '../src/teams/teamDraft';
import en from '../src/i18n/en.json';

// Model teams: roles in steps, each with its own engine, model and thinking level, designed on one page.

type Bend = Partial<Record<string, (payload: unknown) => unknown>>;

function setup({ bots = SAMPLE_BOTS, bend = {}, bridge: given }: { bots?: readonly BotSummary[]; bend?: Bend; bridge?: MajarraBridge } = {}) {
  const mock = given ?? createMockBridge({ bots: [...bots] });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => {
    const bent = bend[channel]?.(payload);
    return bent === undefined ? mock.invoke(channel, payload as never) : Promise.resolve(bent);
  });
  const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  const onStarted = vi.fn();
  const onClose = vi.fn();
  const view = render(<TeamScreen bridge={bridge} bots={bots} onClose={onClose} onStarted={onStarted} />);
  return { mock, bridge, invoke, onStarted, onClose, view, user: userEvent.setup() };
}
type User = ReturnType<typeof userEvent.setup>;

const calls = (invoke: ReturnType<typeof vi.fn>, channel: string) => invoke.mock.calls.filter(([c]) => c === channel).map(([, p]) => p);
const t = (key: keyof typeof en) => en[key];
const fill = (key: keyof typeof en, values: Record<string, string>) => Object.entries(values).reduce((s, [k, v]) => s.replace(`{${k}}`, v), en[key]);

const nameField = () => screen.getByRole('textbox', { name: en.teamName });
const steps = () =>
  within(screen.getByRole('list', { name: en.teamRoles }))
    .getAllByRole('listitem')
    .map((li) => [...li.querySelectorAll('.team-tile-name')].map((n) => n.textContent));
const tile = (name: string) => screen.getAllByRole('button').find((b) => b.className === 'team-tile-open' && b.querySelector('.team-tile-name')?.textContent === name) as HTMLElement;
const pick = (role: string) => screen.getByRole('button', { name: new RegExp(`^${fill('teamPickFor', { role })}`) });
const press = (user: User, name: string) => user.click(screen.getByRole('button', { name }));
async function choose(user: User, of: string, item: string) {
  await user.click(screen.getByRole('button', { name: fill('teamMore', { role: of }) }));
  await user.click(screen.getByRole('menuitem', { name: item }));
}
const openNew = (user: User) => press(user, en.teamNew);
const openReady = (user: User, name: string) => user.click(screen.getByRole('button', { name: new RegExp(`${name}$`) }));

describe('model team: draft and words', () => {
  it('hides the thinking level where an engine has none and keeps it only where the new engine has it', () => {
    expect(effortLevels('claude')).toEqual(['low', 'medium', 'high', 'max']);
    expect(effortLevels('openai')).toEqual(['low', 'medium', 'high']);
    expect(effortLevels('copilot')).toEqual([]);
    const role = newRole([], 'planner', 'claude', 'max');
    expect(withEngine(role, 'openai').effort).toBeNull();
    expect(withEngine({ ...role, effort: 'high' }, 'openai').effort).toBe('high');
    // Another engine does not know the model of the last one.
    expect(withEngine({ ...role, model: 'opus' }, 'codex').model).toBe('');
    // A cap is money, so it goes with the key it was for.
    expect(withEngine({ ...role, engine: 'openai', cap: '2' }, 'gemini').cap).toBe('2');
    expect(withEngine({ ...role, engine: 'openai', cap: 'lots' }, 'codex').cap).toBe('');
    // A role on OpenCode stops at its cap by the cost OpenCode reports.
    expect(withEngine({ ...role, engine: 'openai', cap: '2' }, 'opencode').cap).toBe('2');
  });

  it('reads caps and refuses what main would refuse', () => {
    expect(parseCap('0,5')).toBe(0.5);
    expect(parseCap('')).toBeNull();
    expect(parseCap('0')).toBe('bad');
    expect(parseCap('101')).toBe('bad');
    const draft = { ...teamFrom('build', 'b', 'claude', ['claude']), name: 'x' };
    const [a, b] = draft.roles as [TeamRoleDraft, TeamRoleDraft];
    expect(teamProblems({ ...draft, roles: [{ ...a, kind: 'custom', label: ' ' }, b] })).toEqual(['labelBlank']);
    expect(rolesOf({ ...draft, roles: [{ ...a, model: 'opus', cap: '2' }, b] })?.[0]).toMatchObject({ model: 'opus', capUsd: 2, effort: 'high' });
  });

  it('names each role, numbers a name that comes twice, and lets the reviewer send work back', () => {
    const draft = { ...teamFrom('build', 'b', 'claude', ['claude']), name: 'x' };
    const more = [...draft.roles, newRole(draft.roles, 'builder', 'claude')];
    expect(rolesOf({ ...draft, roles: more })?.map((r) => [r.id, r.label, r.stage, r.reviews])).toEqual([
      ['r1', 'Planner', 0, null],
      ['r2', 'Builder', 1, null],
      ['r3', 'Reviewer', 2, { sendBacks: 2 }],
      ['r4', 'Builder 2', 3, null],
    ]);
    // Steps close up when a role goes, and the first step has nothing to send back.
    expect(settled(draft.roles.slice(2)).map((r) => [r.stage, r.reviews])).toEqual([[0, null]]);
    expect(withKind(more[2] as TeamRoleDraft, 'planner').reviews).toBeNull();
  });

  it('opens and saves a team without losing a word of it', () => {
    const role = { part: 'Read the docs', botId: SAMPLE_BOTS[1]?.id, engine: 'claude', model: 'opus', effort: null, reviews: null, backups: [{ engine: 'openai', model: 'gpt-x' }], capUsd: null, minutes: 20 };
    const roles = [
      { ...role, id: 'a', kind: 'researcher', label: 'Reader', stage: 0 },
      { ...role, id: 'b', kind: 'executor', label: 'Doer', stage: 1 },
      { ...role, id: 'c', kind: 'custom', label: 'Writer', stage: 1 },
      { ...role, id: 'd', kind: 'sidekick', label: 'Helper', stage: null, backups: [] },
    ];
    const team = readTeam({ id: 't', name: 'Mine', botId: 'b', style: 'work', quick: true, asks: 4, roles, createdAt: 'x', updatedAt: 'x' });
    if (team === null) throw new Error('not read');
    expect(rolesOf(draftOf(team))).toEqual(roles);
    expect(draftOf(team)).toMatchObject({ quick: true, asks: 4, style: 'work' });
    expect(readTeam({ ...team, roles: [{ ...roles[0], engine: 'gone' }, ...roles.slice(1)] })).toBeNull();
  });

  it('says "no runs yet" and never makes a number up; a plan says minutes, never money', () => {
    expect(estimateText(t, { runs: 0, plan: false, lowUsd: null, highUsd: null, listLowUsd: null, listHighUsd: null, seconds: null })).toBe(en.teamEstNone);
    expect(estimateText(t, { runs: 7, plan: false, lowUsd: 0.4, highUsd: 0.9, listLowUsd: null, listHighUsd: null, seconds: 360 })).toBe('$0.40 to $0.90, about 6 min, from 7 of your runs');
    expect(estimateText(t, { runs: 3, plan: true, lowUsd: null, highUsd: null, listLowUsd: 1, listHighUsd: 2, seconds: 60 })).toBe('Your plan covers it, about 1 min');
    expect(readRun({ id: 'x', status: 'nope', startedAt: '', sentBack: 0, roles: [] })).toBeNull();
  });
});

describe('designing a team', () => {
  it('builds five roles in four steps with the keyboard only', async () => {
    const { invoke, user } = setup();
    const tabTo = async (name: string | RegExp) => {
      for (let i = 0; i < 60; i++) {
        await user.tab();
        if (document.activeElement === screen.queryByRole('button', { name })) return;
      }
      throw new Error(`Tab never reached ${String(name)}`);
    };
    const add = async (kind: string) => {
      await tabTo(en.teamAdd);
      await user.keyboard('{Enter}');
      await waitFor(() => expect(screen.getAllByRole('menuitem')[0]).toHaveFocus());
      while (document.activeElement?.querySelector('b')?.textContent !== kind) await user.keyboard('{ArrowDown}');
      await user.keyboard('{Enter}');
      expect(tile(kind)).toHaveFocus();
    };
    expect(screen.getByRole('heading', { name: en.teamTitle })).toHaveFocus();
    await tabTo(en.teamNew);
    await user.keyboard('{Enter}');
    expect(steps()).toEqual([['Builder']]);
    await add('Planner');
    await user.keyboard('{Alt>}{ArrowUp}{/Alt}');
    expect(steps()).toEqual([['Planner'], ['Builder']]);
    expect(tile('Planner')).toHaveFocus();
    await add('Researcher');
    await user.keyboard('{Alt>}{ArrowUp}{ArrowUp}{/Alt}');
    await add('Executor');
    await user.keyboard('{Alt>}{ArrowLeft}{/Alt}');
    // In another step it is still what the keyboard is on.
    expect(tile('Executor')).toHaveFocus();
    await add('Reviewer');
    expect(steps()).toEqual([['Researcher'], ['Planner'], ['Builder', 'Executor'], ['Reviewer']]);
    act(() => nameField().focus());
    await user.keyboard('By hand');
    act(() => (screen.getByRole('button', { name: en.teamSave }) as HTMLElement).focus());
    await user.keyboard('{Enter}');
    await waitFor(() => expect(calls(invoke, 'team.save')).toHaveLength(1));
    const [saved] = calls(invoke, 'team.save') as { roles: { kind: string; stage: number }[] }[];
    expect(saved?.roles.map((r) => [r.kind, r.stage])).toEqual([
      ['researcher', 0],
      ['planner', 1],
      ['builder', 2],
      ['executor', 2],
      ['reviewer', 3],
    ]);
  });

  it('drag and buttons give the same draft', async () => {
    const { user, view } = setup();
    await openReady(user, en.teamPresetBuild);
    // Each step 100 px tall, 20 px apart; the drag goes by the middle of what it is over.
    const place = () =>
      view.container.querySelectorAll<HTMLElement>('[data-step]').forEach((el, i) => {
        el.getBoundingClientRect = () => ({ top: i * 120, bottom: i * 120 + 100, height: 100, left: 0, right: 600, width: 600, x: 0, y: i * 120, toJSON: () => ({}) });
      });
    const drag = (name: string, toY: number) => {
      place();
      const from = tile(name);
      const y = 50 + 120 * Number(from.closest('[data-step]')?.getAttribute('data-step')) - 120;
      fireEvent.pointerDown(from, { pointerId: 1, button: 0, clientX: 40, clientY: y });
      fireEvent.pointerMove(window, { pointerId: 1, clientX: 42, clientY: toY });
      fireEvent.pointerUp(window, { pointerId: 1, clientX: 42, clientY: toY });
    };
    drag('Reviewer', 170);
    const dragged = steps();
    expect(dragged).toEqual([['Planner'], ['Builder', 'Reviewer']]);
    // Letting go after a drag is not a press of the role.
    expect(screen.queryByRole('dialog')).toBeNull();
    await press(user, en.teamUndo);
    expect(steps()).toEqual([['Planner'], ['Builder'], ['Reviewer']]);
    await choose(user, 'Reviewer', en.teamBeside);
    expect(steps()).toEqual(dragged);

    drag('Reviewer', 2);
    expect(steps()).toEqual([['Reviewer'], ['Planner'], ['Builder']]);
    await press(user, en.teamUndo);
    await choose(user, 'Reviewer', en.teamAlone);
    await choose(user, 'Reviewer', en.teamEarlier);
    await choose(user, 'Reviewer', en.teamEarlier);
    expect(steps()).toEqual([['Reviewer'], ['Planner'], ['Builder']]);
    // Escape in the middle of a drag, as the app hears it, puts it back.
    place();
    fireEvent.pointerDown(tile('Builder'), { pointerId: 1, button: 0, clientX: 40, clientY: 290 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 40, clientY: 2 });
    expect(view.container.querySelector('[data-drop="before"]')).toBeTruthy();
    act(() => void endHeld());
    expect(steps()).toEqual([['Reviewer'], ['Planner'], ['Builder']]);
    expect(view.container.querySelector('[data-drop]')).toBeNull();
  });

  it('the draft survives a failed save', async () => {
    let fails = true;
    const { bridge, invoke, user, view } = setup({ bend: { 'team.save': () => (fails ? { ok: false, error: { code: 'INTERNAL', message: '' } } : undefined) } });
    await openReady(user, en.teamPresetBuild);
    await user.clear(nameField());
    await user.type(nameField(), 'Mine');
    await press(user, en.teamSave);
    expect(await screen.findByRole('alert')).toHaveTextContent(en.teamErrorSave);
    expect(nameField()).toHaveValue('Mine');
    expect(steps()).toHaveLength(3);
    // Also after looking at the list, and after leaving the page.
    await press(user, en.teamSaved);
    expect(screen.getByText(fill('teamGoOn', { name: 'Mine' }))).toBeTruthy();
    view.unmount();
    render(<TeamScreen bridge={bridge} bots={SAMPLE_BOTS} onClose={vi.fn()} onStarted={vi.fn()} />);
    await user.click(screen.getByText(fill('teamGoOn', { name: 'Mine' })));
    expect(nameField()).toHaveValue('Mine');
    fails = false;
    await press(user, en.teamSave);
    await screen.findByText(en.teamSavedNote);
    expect(calls(invoke, 'team.save')).toHaveLength(2);
    await press(user, en.teamSaved);
    expect(screen.queryByText(fill('teamGoOn', { name: 'Mine' }))).toBeNull();
    expect(screen.getByRole('button', { name: 'Mine' })).toHaveFocus();
  });

  it('a refused model is named on its role and Save says why', async () => {
    const { invoke, user } = setup();
    await openReady(user, en.teamPresetBuild);
    await user.click(pick('Builder'));
    const pop = within(screen.getByRole('dialog', { name: fill('teamPickFor', { role: 'Builder' }) }));
    await user.click(pop.getByRole('radio', { name: /Antigravity/ }));
    await user.type(pop.getByRole('textbox', { name: en.teamModel }), 'claude-opus');
    const why = fill('teamSaysGemini', { engine: 'Google Antigravity' });
    await waitFor(() => expect(tile('Builder')).toHaveAccessibleDescription(why));
    await user.keyboard('{Escape}');
    expect(pick('Builder')).toHaveFocus();
    await press(user, en.teamSave);
    expect(await screen.findByRole('alert')).toHaveTextContent(fill('teamNotSaved', { role: 'Builder', why }));
    expect(calls(invoke, 'team.save')).toHaveLength(1);
    expect(tile('Planner')).not.toHaveAccessibleDescription(why);
  });

  it('says what is not signed in, what takes over, and what may only run while the person is here', async () => {
    const { user } = setup();
    await openNew(user);
    await user.click(pick('Builder'));
    await user.click(screen.getByRole('radio', { name: /Codex/ }));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(tile('Builder')).toHaveAccessibleDescription(expect.stringContaining(fill('teamSaysAlone', { engine: 'Codex' }))));
    expect(tile('Builder')).toHaveAccessibleDescription(expect.stringContaining(en.teamSaysAddBackupAway));
    await user.click(tile('Builder'));
    await press(user, en.botFallbackAdd);
    await press(user, en.teamRoleDone);
    await waitFor(() => expect(tile('Builder')).toHaveAccessibleDescription(expect.stringContaining(fill('teamSaysTakesOverAway', { backup: 'Claude Code' }))));
    // Signed out, it can't start at all, so that is said first.
    await user.click(pick('Builder'));
    await user.click(screen.getByRole('radio', { name: /OpenAI/ }));
    await waitFor(() => expect(tile('Builder')).toHaveAccessibleDescription(`${fill('teamSaysNoKey', { engine: 'OpenAI API' })} ${fill('teamSaysTakesOver', { backup: 'Claude Code' })}`));
  });

  it('a plan role has no money field, an old cap shows with Remove', async () => {
    const mock = createMockBridge({ bots: [...SAMPLE_BOTS] });
    const role = { model: null, effort: 'high' as const, part: null, botId: null, reviews: null, backups: [], minutes: null };
    await mock.invoke('team.save', {
      name: 'Old team',
      botId: SAMPLE_BOTS[0]?.id,
      style: 'work',
      quick: false,
      asks: 10,
      roles: [
        { ...role, id: 'r1', label: 'Planner', stage: 0, kind: 'planner', engine: 'claude', capUsd: 0.5 },
        { ...role, id: 'r2', label: 'Reviewer', stage: 1, kind: 'reviewer', engine: 'openai', capUsd: 2 },
      ],
    } as never);
    const { user } = setup({ bridge: mock });
    await user.click(await screen.findByRole('button', { name: 'Old team' }));
    await waitFor(() => expect(screen.getAllByText(/^\$0\.05.* to \$0\.18.*, about 8 minutes$/).length).toBeGreaterThan(0));
    await user.click(tile('Planner'));
    const kept = fill('teamCapKept', { amount: '0.50' });
    expect(screen.queryByRole('textbox', { name: en.teamCap })).toBeNull();
    expect(screen.getByText(kept)).toBeTruthy();
    await press(user, en.botCapRemove);
    expect(screen.queryByText(kept)).toBeNull();
    await press(user, en.teamRoleDone);
    expect(tile('Planner')).toHaveFocus();
    await user.click(tile('Reviewer'));
    expect(screen.getByRole('textbox', { name: en.teamCap })).toHaveValue('2');
  });

  it('a pack from a friend opens as a draft', async () => {
    const { invoke, user } = setup();
    await openReady(user, en.teamPresetBuild);
    await user.clear(nameField());
    await user.type(nameField(), 'Share me');
    await press(user, en.teamSave);
    await screen.findByText(en.teamSavedNote);
    await choose(user, 'Share me', en.teamExport);
    const text = (await screen.findByRole('textbox', { name: en.teamExport })) as HTMLTextAreaElement;
    expect(text).toHaveFocus();
    expect(text.value).toContain('majarra.team-pack');
    expect(text.value).not.toContain(SAMPLE_BOTS[0]?.id ?? 'none');
    const packText = text.value.replace('Share me', 'From a friend');
    await press(user, en.teamSaved);
    await press(user, en.teamImport);
    const box = screen.getByRole('textbox', { name: en.teamImportText });
    expect(box).toHaveFocus();
    fireEvent.change(box, { target: { value: 'not a pack' } });
    await press(user, en.teamImportGo);
    expect(await screen.findByRole('alert')).toHaveTextContent(en.teamImportInvalid);
    fireEvent.change(box, { target: { value: packText } });
    await press(user, en.teamImportGo);
    await waitFor(() => expect(nameField()).toHaveValue('From a friend'));
    expect(steps()).toEqual([['Planner'], ['Builder'], ['Reviewer']]);
    expect(calls(invoke, 'team.importPack')).toHaveLength(2);
  });

  it('refuses a bad cap and a role without a name before any call, and opens the role at the field', async () => {
    const { invoke, user } = setup();
    await openNew(user);
    await user.type(nameField(), 'T');
    await user.click(pick('Builder'));
    await user.click(screen.getByRole('radio', { name: /OpenAI/ }));
    await user.keyboard('{Escape}');
    await user.click(tile('Builder'));
    await user.type(screen.getByRole('textbox', { name: en.teamCap }), '500');
    await press(user, en.teamRoleDone);
    await press(user, en.teamSave);
    expect(screen.getByRole('textbox', { name: en.teamCap })).toHaveFocus();
    expect(screen.getByRole('textbox', { name: en.teamCap })).toHaveAccessibleDescription(expect.stringContaining(en.teamProblemCap));
    await user.clear(screen.getByRole('textbox', { name: en.teamCap }));
    await user.selectOptions(screen.getByRole('combobox', { name: en.teamKind }), 'custom');
    await press(user, en.teamRoleDone);
    await press(user, en.teamSave);
    expect(screen.getByRole('textbox', { name: en.teamLabel })).toHaveFocus();
    expect(screen.getByText(en.teamProblemLabel, { selector: '.field-error' })).toBeTruthy();
    expect(calls(invoke, 'team.save')).toEqual([]);
    await user.keyboard('Translator');
    await press(user, en.teamRoleDone);
    await press(user, en.teamSave);
    await waitFor(() => expect(calls(invoke, 'team.save')).toHaveLength(1));
    expect((calls(invoke, 'team.save')[0] as { roles: unknown[] }).roles[0]).toMatchObject({ label: 'Translator', engine: 'openai', capUsd: null });
  });

  it('takes changes back and brings them again, by button and by key', async () => {
    const { user } = setup();
    await openReady(user, en.teamPresetBuild);
    await choose(user, 'Builder', en.teamRemove);
    expect(steps()).toEqual([['Planner'], ['Reviewer']]);
    expect(tile('Planner')).toHaveFocus();
    await user.keyboard('{Control>}z{/Control}');
    expect(steps()).toEqual([['Planner'], ['Builder'], ['Reviewer']]);
    await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
    expect(steps()).toEqual([['Planner'], ['Reviewer']]);
    // A name typed is one step, and Ctrl+Z in the field is the field's own.
    await press(user, en.teamUndo);
    await user.type(nameField(), ' two');
    await press(user, en.teamUndo);
    expect(nameField()).toHaveValue(en.teamPresetBuild);
    // The last role of a team stays.
    await user.click(tile('Builder'));
    await press(user, en.teamRemove);
    await user.click(tile('Reviewer'));
    await press(user, en.teamRemove);
    act(() => tile('Planner').focus());
    await user.keyboard('{Delete}');
    expect(steps()).toEqual([['Planner']]);
  });

  it('gives the sidekick its own place, and short messages only while there is one', async () => {
    const { invoke, user } = setup();
    await openReady(user, en.teamPresetBuild);
    expect(screen.queryByRole('switch', { name: en.teamQuick })).toBeNull();
    await press(user, en.teamSidekickAdd);
    expect(tile('Sidekick')).toHaveFocus();
    expect(steps()).toHaveLength(3);
    await user.click(screen.getByRole('switch', { name: en.teamQuick }));
    await user.selectOptions(screen.getByRole('combobox', { name: en.teamAsks }), '5');
    await press(user, en.teamSave);
    await waitFor(() => expect(calls(invoke, 'team.save')).toHaveLength(1));
    expect(calls(invoke, 'team.save')[0]).toMatchObject({ quick: true, asks: 5, roles: [{}, {}, {}, { kind: 'sidekick', stage: null }] });
    await choose(user, 'Sidekick', en.teamRemove);
    expect(screen.getByRole('button', { name: en.teamSidekickAdd })).toHaveFocus();
  });

  it('says what side by side means for files, and what many roles cost', async () => {
    const { user } = setup();
    await openNew(user);
    expect(screen.queryByText(en.teamSameFolder)).toBeNull();
    for (let i = 0; i < 7; i++) {
      await press(user, en.teamAdd);
      await user.click(screen.getByRole('menuitem', { name: en.teamKindBuilder }));
    }
    expect(screen.getByText(en.teamManyRoles)).toBeTruthy();
    await user.keyboard('{Alt>}{ArrowLeft}{/Alt}');
    expect(screen.getByText(en.teamSameFolder)).toBeTruthy();
    await user.click(screen.getByRole('radio', { name: en.teamStyleCompare }));
    expect(screen.queryByText(en.teamSameFolder)).toBeNull();
    expect(screen.getByText(en.teamCompareNote)).toBeTruthy();
    expect(steps()).toHaveLength(1);
  });
});

describe('trying and using a team', () => {
  it('estimates the run, saves and starts it, and then shows what it took', async () => {
    const { invoke, onStarted, user } = setup();
    await openReady(user, en.teamPresetBuild);
    // Claude Code at high has (mock) history on the plan; medium has none yet. A plan has no price.
    await screen.findByText('About 13 minutes');
    expect(screen.getByText(fill('teamTotalUnknown', { n: '1' }))).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\$/);
    await press(user, en.teamRun);
    expect(screen.getByRole('textbox', { name: en.teamGoal })).toHaveFocus();
    expect(screen.getByText(en.teamProblemGoal)).toBeTruthy();
    expect(calls(invoke, 'team.save')).toEqual([]);
    await user.keyboard('Add a search box.');
    await press(user, en.teamRun);
    await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(1));
    expect(calls(invoke, 'team.save')).toMatchObject([{ name: en.teamPresetBuild, botId: SAMPLE_BOTS[0]?.id, roles: [{ effort: 'high' }, { effort: 'medium' }, { effort: 'high' }] }]);
    expect(calls(invoke, 'team.run')).toHaveLength(1);
    await screen.findByText(en.teamStatusDone);
  });

  it('starts a goal and opens a chat with the team on', async () => {
    const { invoke, onStarted, user } = setup();
    await openReady(user, en.teamPresetBuild);
    await user.type(screen.getByRole('textbox', { name: en.teamGoal }), 'Ship the page');
    await press(user, en.teamRunGoal);
    await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(1));
    const [threadId] = onStarted.mock.calls[0]?.[0] as string[];
    expect(calls(invoke, 'thread.setTeam')).toMatchObject([{ threadId }]);
    expect(calls(invoke, 'job.start')).toMatchObject([{ threadId, goal: 'Ship the page', persist: true }]);
    await press(user, en.teamUseChat);
    await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(2));
    expect(calls(invoke, 'thread.setTeam')).toHaveLength(2);
    expect(calls(invoke, 'team.run')).toEqual([]);
    // Nothing changed since, so the team was saved once.
    expect(calls(invoke, 'team.save')).toHaveLength(1);
  });

  it.each([
    ['job.start', en.teamRunGoal, 'BUDGET_REACHED'],
    ['thread.setTeam', en.teamRunGoal, 'NOT_FOUND'],
    ['thread.setTeam', en.teamUseChat, 'NOT_FOUND'],
  ])('leaves no empty chat behind when it cannot start: %s, by "%s"', async (refused, button, code) => {
    const { invoke, onStarted, user } = setup({ bend: { [refused]: () => ({ ok: false, error: { code, message: '' } }) } });
    await openReady(user, en.teamPresetBuild);
    await user.type(screen.getByRole('textbox', { name: en.teamGoal }), 'Ship the page');
    await press(user, button);
    await waitFor(() => expect(calls(invoke, refused)).toHaveLength(1));
    const { threadId } = calls(invoke, refused)[0] as { threadId: string };
    await waitFor(() => expect(calls(invoke, 'thread.delete')).toMatchObject([{ threadId }]));
    expect(onStarted).not.toHaveBeenCalled();
  });

  it('a saved team is one press from a chat in the list', async () => {
    const { invoke, onStarted, user } = setup();
    await user.click(await screen.findByRole('button', { name: fill('teamUseNamed', { name: 'Build and check' }) }));
    await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(1));
    expect(calls(invoke, 'thread.setTeam')).toHaveLength(1);
  });

  it('holds a key in the words back until the person says to send it', async () => {
    const { invoke, user } = setup({ bend: { 'team.run': (p) => ((p as { secretOk?: boolean }).secretOk ? undefined : { ok: false, error: { code: 'SECRET_IN_TEXT', message: '' } }) } });
    await openReady(user, en.teamPresetBuild);
    await user.type(screen.getByRole('textbox', { name: en.teamGoal }), 'Use my key');
    await press(user, en.teamRun);
    expect(await screen.findByRole('alert')).toHaveTextContent(en.teamGoalSecret);
    await press(user, en.teamGoalSecretOk);
    await waitFor(() => expect(calls(invoke, 'team.run')).toHaveLength(2));
    expect(calls(invoke, 'team.run')[1]).toMatchObject({ secretOk: true });
  });
});

describe('the list of teams', () => {
  it('draws a planet only for a role that a bot plays, and what the role does for the rest', () => {
    const bot = SAMPLE_BOTS[1] as BotSummary;
    const roles = [newRole([], 'planner', 'claude', null), { ...newRole([], 'reviewer', 'codex', null), botId: bot.id }, { ...newRole([], 'builder', 'claude', null), botId: 'a bot that is gone' }];
    const { container } = render(<TeamLine roles={roles} bots={SAMPLE_BOTS} />);
    expect(container.querySelectorAll('.role-mark')).toHaveLength(2);
    expect([...container.querySelectorAll('.planet')].map((p) => p.getAttribute('data-color'))).toEqual([bot.avatar]);
  });

  it('delete asks first, and Escape only backs out of the question', async () => {
    const { invoke, user } = setup();
    await user.click(await screen.findByRole('button', { name: 'Build and check' }));
    await choose(user, 'Build and check', en.teamDelete);
    expect(screen.getByRole('button', { name: en.botDeleteKeep })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('button', { name: en.botDeleteKeep })).toBeNull();
    expect(nameField()).toBeTruthy();
    await choose(user, 'Build and check', en.teamDelete);
    await press(user, en.botDeleteConfirm);
    await waitFor(() => expect(calls(invoke, 'team.delete')).toHaveLength(1));
    expect(await screen.findByRole('heading', { name: en.teamTitle })).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Build and check' })).toBeNull();
  });

  it('Escape goes back one page at a time', async () => {
    const { onClose, user } = setup();
    await user.click(await screen.findByRole('button', { name: 'Build and check' }));
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Build and check' })).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a team only looked at is not kept as unsaved, and a copy is', async () => {
    const { user } = setup();
    await openReady(user, en.teamPresetBuild);
    await press(user, en.teamSaved);
    expect(screen.queryByText(en.teamUnsaved)).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'Build and check' }));
    await choose(user, 'Build and check', en.teamCopyOf);
    expect(nameField()).toHaveValue(fill('teamCopyName', { name: 'Build and check' }));
  });

  it('says when the teams cannot be read, and reads them again', async () => {
    let fails = true;
    const { user } = setup({ bend: { 'team.list': () => (fails ? { ok: false, error: { code: 'INTERNAL', message: '' } } : undefined) } });
    expect(await screen.findByRole('alert')).toHaveTextContent(en.teamErrorList);
    // The ready-made ones are still there to start from.
    expect(screen.getByRole('button', { name: new RegExp(`${en.teamPresetBuild}$`) })).toBeTruthy();
    fails = false;
    await press(user, en.retry);
    await screen.findByRole('button', { name: 'Build and check' });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('works as the bot picked, and asks for a bot when there is none', async () => {
    const { invoke, user, view } = setup();
    await openNew(user);
    await user.click(screen.getByRole('button', { name: new RegExp(en.teamBot) }));
    await user.click(screen.getByRole('menuitemradio', { name: 'Researcher' }));
    await user.type(nameField(), 'R');
    await press(user, en.teamSave);
    await waitFor(() => expect(calls(invoke, 'team.save')).toEqual([expect.objectContaining({ botId: SAMPLE_BOTS[1]?.id })]));
    view.unmount();
    setup({ bots: [] });
    expect(screen.getByText(en.teamNeedBots)).toBeTruthy();
  });

  it('is in the palette', () => {
    const run = vi.fn();
    const base = { threads: [], canChat: true, newChat: vi.fn(), focusComposer: vi.fn(), openThread: vi.fn(), stopAll: vi.fn() };
    expect(appCommands(base).some((c) => c.id === 'model-team')).toBe(false);
    const found = appCommands({ ...base, openTeam: run }).find((c) => c.id === 'model-team');
    expect(found).toMatchObject({ label: en.teamTitle, group: 'go' });
    expect(found?.alt).toContain(en.cmdTeamAlt);
  });

  it('has one name in the sidebar, the palette and on the screen, and is found by the words people use', () => {
    const place = MORE_PLACES.find((p) => p.id === 'team');
    expect(place && en[place.name]).toBe(en.teamTitle);
    const fn = vi.fn();
    const all = appCommands({ threads: [], canChat: true, newChat: fn, focusComposer: fn, openThread: fn, stopAll: fn, openTeam: fn, openUsage: fn, openSettings: fn, openSkills: fn, openDocuments: fn, openMeetings: fn, openTrophies: fn });
    expect(filterCommands(all, 'teams')[0]?.id).toBe('model-team');
    expect(filterCommands(all, 'model team')[0]?.id).toBe('model-team');
    expect(filterCommands(all, 'pipeline')[0]?.id).toBe('model-team');
    expect(filterCommands(all, 'limits')[0]?.label).toBe(en.cmdUsage);
  });
});
