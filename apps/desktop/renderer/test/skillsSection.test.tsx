import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SkillsSection } from '../src/skills/SkillsSection';
import { readSkill } from '../src/skills/api';
import { createMockBridge } from '../src/mockBridge';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import { fillTemplate } from '../src/galaxy/model';
import en from '../src/i18n/en.json';

function setup(botId: string | null = null) {
  const mock = createMockBridge({});
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  const user = userEvent.setup();
  render(
    <SkillsSection bridge={bridge} botId={botId} />,
  );
  return { user, invoke };
}

describe('P12-S3 skills: written instructions become a skill only when saved', () => {
  it('drafts from instructions, keeps nothing until Save, then lists it', async () => {
    const { user, invoke } = setup();
    await screen.findByText(/No skills yet/);
    await user.click(screen.getByRole('button', { name: /^New skill/ }));
    await user.type(screen.getByLabelText(/Write it in your own words/), 'Weekly expense report{enter}Add each receipt to the sheet.');
    await user.click(screen.getByRole('button', { name: 'Draft the skill' }));
    expect(await screen.findByText('A draft. Nothing is kept until you save it.')).toBeInTheDocument();
    expect(invoke.mock.calls.some(([c]) => c === 'skills.save')).toBe(false);
    expect(screen.getByLabelText(/^Name/)).toHaveValue('weekly-expense-report');
    expect(screen.getByLabelText('Steps')).toHaveValue('Add each receipt to the sheet.');
    await user.click(screen.getByRole('button', { name: 'Save skill' }));
    expect(await screen.findByText('Saved the skill Weekly expense report.')).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: 'Skills' });
    expect(within(list).getByText('Weekly expense report', { selector: '.skills-name' })).toBeInTheDocument();
    expect(within(list).getByText(fillTemplate(en.skillMeta, { version: '1', uses: '0' }))).toBeInTheDocument();
  });

  it('says why a save was refused, in words', async () => {
    const { user } = setup();
    await screen.findByText(/No skills yet/);
    await user.click(screen.getByRole('button', { name: /^New skill/ }));
    await user.type(screen.getByLabelText(/Write it in your own words/), 'Call the API{enter}Send sk-abcdefghijklmnopqrstuvwxyz123456 as the key.');
    await user.click(screen.getByRole('button', { name: 'Draft the skill' }));
    await user.click(await screen.findByRole('button', { name: 'Save skill' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("A skill can't hold a key, token, card or bank number.");
  });

  it('removes a skill only after the question', async () => {
    const { user } = setup('bot-1');
    await screen.findByText(/No skills yet/);
    await user.click(screen.getByRole('button', { name: /^New skill/ }));
    await user.type(screen.getByLabelText(/Write it in your own words/), 'Greet{enter}Say hello.');
    await user.click(screen.getByRole('button', { name: 'Draft the skill' }));
    await user.click(await screen.findByRole('button', { name: 'Save skill' }));
    await screen.findByRole('list', { name: 'Skills' });
    await user.click(screen.getByRole('button', { name: /^More for / }));
    await user.click(screen.getByRole('menuitem', { name: 'Remove' }));
    expect(screen.getByText(/Remove the skill Greet\?/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(screen.getByRole('list', { name: 'Skills' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^More for / }));
    await user.click(screen.getByRole('menuitem', { name: 'Remove' }));
    await user.click(screen.getAllByRole('button', { name: 'Remove' })[0] as HTMLElement);
    expect(await screen.findByText('Removed the skill Greet.')).toBeInTheDocument();
  });

  it('shows its heading and nothing else without the channel', async () => {
    setup(null);
    expect(await screen.findByText('Skills')).toBeInTheDocument();
  });

  it('reads only well-formed skills from main', () => {
    expect(readSkill({ name: 'Bad Name', description: 'x', origin: 'user', version: 1, uses: 0, lastUsed: null, botId: null })).toBeNull();
    expect(readSkill({ name: 'ok', description: 'x', origin: 'user', version: 1, uses: 0, lastUsed: null, botId: null })).not.toBeNull();
  });
});
