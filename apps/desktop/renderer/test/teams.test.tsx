import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BotSummary, BridgeChannel, MajarraBridge } from '../src/bridge';
import { appCommands } from '../src/palette/appCommands';
import { filterCommands } from '../src/palette/fuzzy';
import { MORE_PLACES } from '../src/shell/sidePlaces';
import { createMockBridge, SAMPLE_BOTS } from '../src/mockBridge';
import { TeamScreen, estimateText } from '../src/teams/TeamScreen';
import { draftOf, effortLevels, newRole, parseCap, readRun, readTeam, rolesOf, settled, starterDraft, teamProblems, withEngine, withKind, type TeamRoleDraft } from '../src/teams/model';
import en from '../src/i18n/en.json';

// Model teams: roles with their own engine, model, effort and cap; an estimate before the run.

function setup(bots: readonly BotSummary[] = SAMPLE_BOTS) {
  const mock = createMockBridge({ bots: [...bots] });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  const onStarted = vi.fn();
  render(
    <TeamScreen bridge={bridge} bots={bots} onClose={vi.fn()} onStarted={onStarted} />,
  );
  return { invoke, onStarted, user: userEvent.setup() };
}

const calls = (invoke: ReturnType<typeof vi.fn>, channel: string) => invoke.mock.calls.filter(([c]) => c === channel).map(([, p]) => p);
const t = (key: keyof typeof en) => en[key];

describe('model team: draft and words', () => {
  it('hides effort where an engine has none and keeps it only where the new engine has it', () => {
    expect(effortLevels('claude')).toEqual(['low', 'medium', 'high', 'max']);
    expect(effortLevels('openai')).toEqual(['low', 'medium', 'high']);
    expect(effortLevels('copilot')).toEqual([]);
    const role = newRole([], 'planner', 'claude', 'max');
    expect(withEngine(role, 'openai').effort).toBeNull();
    expect(withEngine({ ...role, effort: 'high' }, 'openai').effort).toBe('high');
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
    const draft = { ...starterDraft('b', 'claude'), name: 'x' };
    const [a, b] = draft.roles as [TeamRoleDraft, TeamRoleDraft];
    expect(teamProblems({ ...draft, roles: [{ ...a, kind: 'custom', label: ' ' }, b] })).toEqual(['labelBlank']);
    expect(rolesOf({ ...draft, roles: [{ ...a, model: 'opus', cap: '2' }, b] })?.[0]).toMatchObject({ model: 'opus', capUsd: 2, effort: 'high' });
  });

  it('names each role, numbers a name that comes twice, and lets the reviewer send work back', () => {
    const draft = { ...starterDraft('b', 'claude'), name: 'x' };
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

  it('opens and saves a team it cannot draw yet without losing a word of it', () => {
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

const roleButton = (n: number) => screen.getByRole('button', { name: new RegExp(`^${en.teamRoleN.replace('{n}', String(n))} `) });
const rolesShown = () => screen.getAllByRole('button', { name: /^Role \d / }).map((b) => b.textContent);
const panel = (n: number) => within(screen.getByRole('group', { name: en.teamRoleN.replace('{n}', String(n)) }));
async function openRole(user: ReturnType<typeof userEvent.setup>, n: number) {
  await user.click(roleButton(n));
  expect(roleButton(n)).toHaveAttribute('aria-expanded', 'true');
  return panel(n);
}

describe('model team screen', () => {
  it('starts as plan, build, review on the bot engine, estimates per role and in total, and runs', async () => {
    const { invoke, onStarted, user } = setup();
    // The page starts short: the roles in order, closed; pressing one opens its settings under the row.
    expect(rolesShown()).toEqual(['Role 1 Planner Claude Code', 'Role 2 Builder Claude Code', 'Role 3 Reviewer Claude Code']);
    expect(screen.queryByRole('combobox')).toBeNull();
    // Claude Code at high has (mock) history on the plan; medium has none yet. A plan has no price.
    await waitFor(() => expect(screen.getByText('About 13 minutes')).toBeTruthy());
    expect(screen.getByText(en.teamTotalUnknown.replace('{n}', '1'))).toBeTruthy();
    expect(screen.getByText(en.teamTotalPlan)).toBeTruthy();
    await openRole(user, 1);
    expect(screen.getByText('Your plan covers it, about 6 min')).toBeTruthy();
    await openRole(user, 2);
    expect(screen.getByText(en.teamEstNone)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\$/);

    await user.type(screen.getByRole('textbox', { name: en.teamName }), 'Feature');
    await user.type(screen.getByRole('textbox', { name: en.teamGoal }), 'Add a dark mode switch.');
    await user.click(screen.getByRole('button', { name: en.teamRun }));
    await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(1));
    const [saved] = calls(invoke, 'team.save') as { name: string; botId: string; roles: { engine: string; effort: string | null }[] }[];
    expect(saved).toMatchObject({ name: 'Feature', botId: SAMPLE_BOTS[0]?.id });
    expect(saved?.roles.map((r) => r.effort)).toEqual(['high', 'medium', 'high']);
    expect(calls(invoke, 'team.run')).toHaveLength(1);
    // The run shows beside its estimate once listed.
    await waitFor(() => expect(screen.getByText(en.teamStatusDone)).toBeTruthy());
  });

  it('hides effort for an engine without it and sends null; refuses a bad cap before any call', async () => {
    const { invoke, user } = setup();
    let first = await openRole(user, 1);
    // A plan has limits of its own, so there is no cap to set until the role runs on a key.
    expect(first.queryByRole('textbox', { name: en.teamCap })).toBeNull();
    await user.selectOptions(first.getByRole('combobox', { name: en.teamEngine }), 'openai');
    await user.type(first.getByRole('textbox', { name: en.teamCap }), '500');
    await user.type(screen.getByRole('textbox', { name: en.teamName }), 'T');
    // The problem opens its role again and takes the focus.
    await user.click(roleButton(1));
    await user.click(screen.getByRole('button', { name: en.teamSave }));
    first = panel(1);
    expect(first.getByRole('textbox', { name: en.teamCap })).toHaveFocus();
    expect(first.getByRole('textbox', { name: en.teamCap })).toHaveAccessibleDescription(expect.stringContaining(en.teamProblemCap));
    expect(roleButton(1)).toHaveTextContent(en.teamProblemRole);
    expect(calls(invoke, 'team.save')).toEqual([]);
    await user.selectOptions(first.getByRole('combobox', { name: en.teamEngine }), 'copilot');
    expect(first.queryByRole('radio')).toBeNull();
    expect(first.getByText(en.teamEffortNone)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: en.teamSave }));
    await waitFor(() => expect(calls(invoke, 'team.save')).toHaveLength(1));
    expect((calls(invoke, 'team.save')[0] as { roles: unknown[] }).roles[0]).toMatchObject({ engine: 'copilot', effort: null, capUsd: null });
  });

  it('adds a role up to five and removes down to two, one open at a time', async () => {
    const { user } = setup();
    const add = () => screen.queryByRole('button', { name: en.teamAdd });
    while (add()) await user.click(add() as HTMLElement);
    expect(rolesShown()).toHaveLength(5);
    expect(panel(5).getByRole('combobox', { name: en.teamKind })).toHaveFocus();
    for (let n = 5; n > 2; n--) {
      if (roleButton(n).getAttribute('aria-expanded') !== 'true') await openRole(user, n);
      await user.click(panel(n).getByRole('button', { name: en.teamRemove.replace('{n}', String(n)) }));
      expect(roleButton(n - 1)).toHaveFocus();
    }
    expect((await openRole(user, 1)).queryByRole('button', { name: /^Remove/ })).toBeNull();
  });

  it('a role of your own needs a name; an empty form points at the first thing to fill', async () => {
    const { invoke, user } = setup();
    await user.click(screen.getByRole('button', { name: en.teamRun }));
    expect(screen.getByRole('textbox', { name: en.teamName })).toHaveFocus();
    expect(screen.getByText(en.teamProblemName)).toBeTruthy();
    expect(screen.getByText(en.teamProblemGoal)).toBeTruthy();
    await user.keyboard('Feature');
    const first = await openRole(user, 1);
    await user.selectOptions(first.getByRole('combobox', { name: en.teamKind }), 'custom');
    expect(first.getByText(en.teamProblemLabel)).toBeTruthy();
    await user.type(first.getByRole('textbox', { name: en.teamLabel }), 'Translator');
    expect(rolesShown()[0]).toBe('Role 1 Translator Claude Code');
    await user.click(screen.getByRole('button', { name: en.teamRun }));
    expect(screen.getByRole('textbox', { name: en.teamGoal })).toHaveFocus();
    expect(calls(invoke, 'team.save')).toEqual([]);
  });

  it('a cap from before is said on a plan role and can go; a run on a key shows its cost', async () => {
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
    render(<TeamScreen bridge={mock} bots={SAMPLE_BOTS} onClose={vi.fn()} onStarted={vi.fn()} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Old team' }));
    await waitFor(() => expect(screen.getAllByText(/^\$0\.05.* to \$0\.18.*, about 8 minutes$/).length).toBeGreaterThan(0));
    const first = await openRole(user, 1);
    const kept = en.teamCapKept.replace('{amount}', '0.50');
    expect(first.getByText(kept)).toBeTruthy();
    await user.click(first.getByRole('button', { name: en.botCapRemove }));
    expect(first.queryByText(kept)).toBeNull();
    expect((await openRole(user, 2)).getByRole('textbox', { name: en.teamCap })).toHaveValue('2');
  });

  it('a changed draft can start over, with no team saved yet too', async () => {
    const { user } = setup();
    const over = () => screen.queryByRole('button', { name: en.teamStartOver });
    expect(over()).toBeNull();
    await user.type(screen.getByRole('textbox', { name: en.teamName }), 'Wrong');
    await user.click(screen.getByRole('button', { name: en.teamAdd }));
    expect(rolesShown()).toHaveLength(4);
    await user.click(over() as HTMLElement);
    expect(rolesShown()).toHaveLength(3);
    expect(screen.getByRole('textbox', { name: en.teamName })).toHaveValue('');
    expect(screen.getByRole('textbox', { name: en.teamName })).toHaveFocus();
    expect(over()).toBeNull();
  });

  it('delete asks first, and Escape only backs out of the question', async () => {
    const { invoke, user } = setup();
    await user.type(screen.getByRole('textbox', { name: en.teamName }), 'Gone soon');
    await user.click(screen.getByRole('button', { name: en.teamSave }));
    await screen.findByRole('button', { name: en.teamDelete });
    // Saving does not ask for a goal; only a run needs one.
    expect(screen.queryByText(en.teamProblemGoal)).toBeNull();
    await user.click(screen.getByRole('button', { name: en.teamDelete }));
    expect(screen.getByRole('button', { name: en.botDeleteKeep })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: en.teamDelete })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: en.teamDelete }));
    await user.click(screen.getByRole('button', { name: en.botDeleteConfirm }));
    await waitFor(() => expect(calls(invoke, 'team.delete')).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Gone soon' })).toBeNull());
    expect(screen.getByRole('textbox', { name: en.teamName })).toHaveValue('');
  });

  it('saves as a preset, shares a pack and imports it again', async () => {
    const { invoke, user } = setup();
    await user.type(screen.getByRole('textbox', { name: en.teamName }), 'Share me');
    await user.click(screen.getByRole('button', { name: en.teamSave }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Share me' })).toBeTruthy());
    await user.click(screen.getByRole('button', { name: en.teamExport }));
    const text = (await screen.findByRole('textbox', { name: en.teamExport })) as HTMLTextAreaElement;
    expect(text.value).toContain('majarra.team-pack');
    expect(text.value).not.toContain(SAMPLE_BOTS[0]?.id ?? 'none');
    const packText = text.value;
    await user.click(screen.getByRole('button', { name: en.teamImport }));
    const box = screen.getByRole('textbox', { name: en.teamImportText }) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: packText } });
    await user.click(screen.getByRole('button', { name: en.teamImportGo }));
    await waitFor(() => expect(calls(invoke, 'team.importPack')).toHaveLength(1));
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Share me' })).toHaveLength(2));
  });

  it('shows its heading and the role kinds, and works as the bot picked', async () => {
    const { invoke, user } = setup();
    expect(screen.getByRole('heading', { name: en.teamTitle })).toHaveFocus();
    expect((await openRole(user, 1)).getAllByRole('option', { name: en.teamKindPlanner })).toHaveLength(1);
    await user.click(screen.getByRole('radio', { name: 'Researcher' }));
    await user.type(screen.getByRole('textbox', { name: en.teamName }), 'R');
    await user.click(screen.getByRole('button', { name: en.teamSave }));
    await waitFor(() => expect(calls(invoke, 'team.save')).toEqual([expect.objectContaining({ botId: SAMPLE_BOTS[1]?.id })]));
  });

  it('asks for a bot when there is none', () => {
    setup([]);
    expect(screen.getByText(en.teamNeedBots)).toBeTruthy();
  });

  it('is in the palette', () => {
    const run = vi.fn();
    const base = { threads: [], canChat: true, newChat: vi.fn(), focusComposer: vi.fn(), openThread: vi.fn(), stopAll: vi.fn() };
    expect(appCommands(base).some((c) => c.id === 'model-team')).toBe(false);
    const found = appCommands({ ...base, openTeam: run }).find((c) => c.id === 'model-team');
    expect(found?.label).toBe(en.cmdTeam);
    expect(found?.alt).toContain(en.cmdTeamAlt);
  });

  it('has one name in the sidebar, the palette and on the screen, and is found by the words people use', () => {
    const place = MORE_PLACES.find((p) => p.id === 'team');
    expect(place && en[place.name]).toBe(en.teamTitle);
    expect(en.cmdTeam).toBe(en.teamTitle);
    const fn = vi.fn();
    const all = appCommands({ threads: [], canChat: true, newChat: fn, focusComposer: fn, openThread: fn, stopAll: fn, openTeam: fn, openUsage: fn, openSettings: fn, openSkills: fn, openPipeline: fn, openDocuments: fn, openMeetings: fn, openTrophies: fn });
    expect(filterCommands(all, 'teams')[0]?.id).toBe('model-team');
    expect(filterCommands(all, 'limits')[0]?.label).toBe(en.cmdUsage);
  });
});
