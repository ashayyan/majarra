import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BotSummary, BridgeChannel, MajarraBridge } from '../src/bridge';
import { I18nProvider, type Locale } from '../src/i18n';
import { appCommands } from '../src/palette/appCommands';
import { createMockBridge, SAMPLE_BOTS } from '../src/mockBridge';
import { TeamScreen, estimateText } from '../src/teams/TeamScreen';
import { effortLevels, parseCap, readRun, rolesOf, starterDraft, teamProblems, withEngine, type TeamRoleDraft } from '../src/teams/model';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';

// Model teams: roles with their own engine, model, effort and cap; an estimate before the run.

function setup(locale: Locale = 'en', bots: readonly BotSummary[] = SAMPLE_BOTS) {
  const mock = createMockBridge({ bots: [...bots] });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  const onStarted = vi.fn();
  render(
    <I18nProvider locale={locale}>
      <TeamScreen bridge={bridge} bots={bots} onClose={vi.fn()} onStarted={onStarted} />
    </I18nProvider>,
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
    const role = { kind: 'planner' as const, label: '', engine: 'claude' as const, model: '', effort: 'max' as const, cap: '' };
    expect(withEngine(role, 'openai').effort).toBeNull();
    expect(withEngine({ ...role, effort: 'high' }, 'openai').effort).toBe('high');
  });

  it('reads caps with Arabic digits and refuses what main would refuse', () => {
    expect(parseCap('٠٫٥')).toBe(0.5);
    expect(parseCap('')).toBeNull();
    expect(parseCap('0')).toBe('bad');
    expect(parseCap('101')).toBe('bad');
    const draft = { ...starterDraft('b', 'claude'), name: 'x' };
    const [a, b] = draft.roles as [TeamRoleDraft, TeamRoleDraft];
    expect(teamProblems({ ...draft, roles: [{ ...a, kind: 'custom', label: ' ' }, b] })).toEqual(['labelBlank']);
    expect(rolesOf({ ...draft, roles: [{ ...a, model: 'opus', cap: '2' }, b] })?.[0]).toMatchObject({ model: 'opus', capUsd: 2, effort: 'high' });
  });

  it('says "no runs yet" and never makes a number up; a plan shows its list value', () => {
    expect(estimateText(t, { runs: 0, plan: false, lowUsd: null, highUsd: null, listLowUsd: null, listHighUsd: null, seconds: null })).toBe(en.teamEstNone);
    expect(estimateText(t, { runs: 7, plan: false, lowUsd: 0.4, highUsd: 0.9, listLowUsd: null, listHighUsd: null, seconds: 360 })).toBe('$0.40 to $0.90, about 6 min, from 7 of your runs');
    expect(estimateText(t, { runs: 3, plan: true, lowUsd: null, highUsd: null, listLowUsd: 1, listHighUsd: 2, seconds: 60 })).toContain('Your plan covers it');
    expect(readRun({ id: 'x', status: 'nope', startedAt: '', sentBack: 0, roles: [] })).toBeNull();
  });
});

describe('model team screen', () => {
  it('starts as plan, build, review on the bot engine, estimates per role and in total, and runs', async () => {
    const { invoke, onStarted, user } = setup();
    expect(screen.getAllByText(en.teamRoleN.replace('{n}', '3'))).toHaveLength(1);
    // Claude Code at high has (mock) history on the plan; medium has none yet.
    await waitFor(() => expect(screen.getAllByText(/Your plan covers it/).length).toBeGreaterThan(0));
    expect(screen.getAllByText(en.teamEstNone).length).toBeGreaterThan(0);
    expect(screen.getByText(en.teamTotalUnknown.replace('{n}', '1'))).toBeTruthy();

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
    const first = screen.getAllByRole('listitem').find((li) => li.className === 'team-role') as HTMLElement;
    await user.selectOptions(within(first).getByRole('combobox', { name: en.teamEngine }), 'copilot');
    expect(within(first).queryByRole('radio')).toBeNull();
    expect(within(first).getByText(en.teamEffortNone)).toBeTruthy();
    await user.type(within(first).getByRole('textbox', { name: en.teamCap }), '500');
    await user.type(screen.getByRole('textbox', { name: en.teamName }), 'T');
    await user.click(screen.getByRole('button', { name: en.teamSave }));
    expect(screen.getByText(en.teamProblemCap)).toBeTruthy();
    expect(calls(invoke, 'team.save')).toEqual([]);
    await user.clear(within(first).getByRole('textbox', { name: en.teamCap }));
    await user.click(screen.getByRole('button', { name: en.teamSave }));
    await waitFor(() => expect(calls(invoke, 'team.save')).toHaveLength(1));
    expect((calls(invoke, 'team.save')[0] as { roles: { engine: string; effort: unknown }[] }).roles[0]).toMatchObject({ engine: 'copilot', effort: null });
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

  it('reads in Arabic', async () => {
    setup('ar');
    expect(screen.getByRole('heading', { name: ar.teamTitle })).toBeTruthy();
    expect(screen.getAllByRole('option', { name: ar.teamKindPlanner }).length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.getAllByText(ar.teamEstNone).length).toBeGreaterThan(0));
  });

  it('asks for a bot when there is none', () => {
    setup('en', []);
    expect(screen.getByText(en.teamNeedBots)).toBeTruthy();
  });

  it('is in the palette in both languages, and its planets turn only with motion allowed', () => {
    const run = vi.fn();
    const base = { locale: 'ar' as const, theme: 'dark' as const, threads: [], canChat: true, newChat: vi.fn(), focusComposer: vi.fn(), openThread: vi.fn(), toggleTheme: vi.fn(), setLocale: vi.fn(), stopAll: vi.fn() };
    expect(appCommands(base).some((c) => c.id === 'model-team')).toBe(false);
    const found = appCommands({ ...base, openTeam: run }).find((c) => c.id === 'model-team');
    expect(found?.label).toBe(ar.cmdTeam);
    expect(found?.alt).toContain(en.cmdTeam);
    const css = readFileSync(join(process.cwd(), 'src/styles/motion.css'), 'utf8');
    expect(css).toMatch(/:root:not\(\[data-motion='still'\]\) \.team-orbit-arm \{\s*animation: team-orbit-turn/);
    // At rest each planet sits at its start angle.
    expect(readFileSync(join(process.cwd(), 'src/styles/team.css'), 'utf8')).toMatch(/\.team-orbit-arm \{[^}]*transform: rotate\(var\(--start\)\)/);
  });
});
