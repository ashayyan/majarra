import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockBridge, SAMPLE_BOTS } from '../src/mockBridge';
import { SkillsSection } from '../src/skills/SkillsSection';
import { LearnedSection } from '../src/settings/LearnedSection';
import { BotEditor } from '../src/bots/BotEditor';
import { EngineConnect } from '../src/engines/EngineConnect';
import { ENGINES } from '../src/engines/detect';
import en from '../src/i18n/en.json';

// Dec 17 tidy-up: skills are listed in one place (the Skills pop-up); the memory panel, Settings'
// What Majarra learned and the bot editor link there. Not signed in is a slim banner.
const wrap = (ui: React.ReactNode) => render(<>{ui}</>);

describe('skills in one place', () => {
  it('the memory panel section shows no list of skills, only a way to the pop-up', async () => {
    const onOpenSkills = vi.fn();
    wrap(<SkillsSection bridge={createMockBridge()} botId={null} onOpenSkills={onOpenSkills} />);
    const section = screen.getByRole('region', { name: en.skillsTitle });
    expect(within(section).queryByRole('list', { name: en.skillsTitle })).toBeNull();
    await userEvent.setup().click(within(section).getByRole('button', { name: new RegExp(`^${en.skillsOpenPopup}`) }));
    expect(onOpenSkills).toHaveBeenCalledOnce();
    expect(within(section).getByRole('button', { name: new RegExp(`^${en.skillNew}`) })).toBeInTheDocument();
  });

  it('What Majarra learned leaves suggested skills to the pop-up and says how many wait there', async () => {
    const onOpenSkills = vi.fn();
    const base = { id: 'p1', kind: 'memory', scope: 'user', botName: null, text: 'Likes the numbers first.', skillName: null, skillSteps: null, updatesSkill: false, threadId: 't1', createdAt: '2026-12-12T12:00:00.000Z', action: 'add', before: null, outside: false } as const;
    const proposals = [base, { ...base, id: 'p2' }, { ...base, id: 'p3', kind: 'skill', scope: null, skillName: 'weekly-update', skillSteps: '1. Numbers.' }] as const;
    wrap(<LearnedSection bridge={createMockBridge({ learn: { proposals: [...proposals] } })} onOpenSkills={onOpenSkills} />);
    const section = await screen.findByRole('region', { name: en.learnTitle });
    expect(await within(section).findByText(en.learnSkillsElsewhere.replace('{count}', '1'), { exact: false })).toBeInTheDocument();
    expect(within(section).getAllByTestId('learned-card')).toHaveLength(2);
    await userEvent.setup().click(within(section).getByRole('button', { name: new RegExp(`^${en.skillsOpenPopup}`) }));
    expect(onOpenSkills).toHaveBeenCalledOnce();
  });

  it('the bot editor links to the pop-up for an existing bot', async () => {
    const onOpenSkills = vi.fn();
    const bot = SAMPLE_BOTS[0];
    if (!bot) throw new Error('no sample bot');
    wrap(<BotEditor bridge={createMockBridge()} bots={SAMPLE_BOTS} bot={bot} onClose={vi.fn()} onDone={vi.fn()} onOpenSkills={onOpenSkills} />);
    await userEvent.setup().click(screen.getByRole('button', { name: en.skillsOpenPopup }));
    expect(onOpenSkills).toHaveBeenCalledOnce();
  });
});

describe('not signed in is a slim banner', () => {
  it('keeps the name, the state, Sign in and Check again on one line, with no steps under them', () => {
    wrap(
      <EngineConnect bridge={createMockBridge()} engine={ENGINES.claude} status={{ kind: 'detected', result: { state: 'signed_out' } as never }} onRecheck={() => {}} slim />,
    );
    const card = screen.getByRole('region', { name: 'Claude Code' });
    expect(card).toHaveAttribute('data-slim', 'true');
    expect(within(card).getByText(en.engineSignedOut)).toBeVisible();
    expect(within(card).getByRole('button', { name: en.engineRecheck })).toBeVisible();
    expect(within(card).getByRole('button', { name: `${en.accSignIn}, Claude Code` })).toBeVisible();
    expect(within(card).queryByText(en.engineStepSignIn)).toBeNull();
  });
});
