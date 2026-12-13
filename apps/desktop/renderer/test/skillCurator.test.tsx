/** P8-B4: the skill curator's suggestions, stale marks, undo and the archive. */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import { I18nProvider, type Locale } from '../src/i18n';
import { CuratorCards } from '../src/settings/CuratorCards';
import { LearnedSection } from '../src/settings/LearnedSection';
import { readSkill } from '../src/skills/api';
import { SkillsSection } from '../src/skills/SkillsSection';
import { createMockBridge, type MockBridgeOptions } from '../src/mockBridge';

function bridgeFor(options: MockBridgeOptions) {
  const mock = createMockBridge(options);
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  return { bridge, invoke };
}
const called = (invoke: ReturnType<typeof vi.fn>, channel: BridgeChannel) => invoke.mock.calls.filter(([c]) => c === channel);

const SEED: MockBridgeOptions['skills'] = [
  { name: 'monthly-close', description: 'Close the month', body: 'Steps.', idle: 'due' },
  { name: 'tax-forms', description: 'Fill the tax forms', body: 'Steps.', idle: 'stale' },
  { name: 'invoice', description: 'Send the invoice', body: 'New steps.', previous: [{ description: 'Send the invoice', body: 'Old steps.' }] },
  { name: 'old-greeting', description: 'An old greeting', body: 'Say hi.', archived: true },
];

describe('curator suggestions in What Majarra learned (P8-B4)', () => {
  it('suggests archiving a skill unused for 30 days, and moves it only on Archive', async () => {
    const { bridge, invoke } = bridgeFor({ skills: SEED });
    const user = userEvent.setup();
    render(
      <I18nProvider locale="en">
        <CuratorCards bridge={bridge} />
      </I18nProvider>,
    );
    const list = await screen.findByRole('list', { name: "Skills you haven't used lately" });
    const card = within(list).getByTestId('curator-card');
    expect(card).toHaveTextContent('Unused skill: monthly-close');
    expect(card).toHaveTextContent('Close the month');
    expect(card).toHaveTextContent(/Not used for 30 days/);
    // Only the due skill, not the stale one.
    expect(within(list).getAllByTestId('curator-card')).toHaveLength(1);
    expect(called(invoke, 'skills.archive')).toHaveLength(0);
    await user.click(within(card).getByRole('button', { name: 'Archive' }));
    expect(called(invoke, 'skills.archive')[0]?.[1]).toEqual({ name: 'monthly-close', botId: null });
    expect(await screen.findByRole('status')).toHaveTextContent('Moved monthly-close to the archive.');
    expect(screen.queryByTestId('curator-card')).toBeNull();
  });

  it('Not now keeps the skill where it is', async () => {
    const { bridge, invoke } = bridgeFor({ skills: SEED });
    const user = userEvent.setup();
    render(
      <I18nProvider locale="ar">
        <CuratorCards bridge={bridge} />
      </I18nProvider>,
    );
    const card = await screen.findByTestId('curator-card');
    await user.click(within(card).getByRole('button', { name: 'ليس الآن' }));
    expect(called(invoke, 'skills.keepActive')[0]?.[1]).toEqual({ name: 'monthly-close', botId: null });
    expect(called(invoke, 'skills.archive')).toHaveLength(0);
    await waitFor(() => expect(screen.queryByTestId('curator-card')).toBeNull());
  });

  it('shows nothing without suggestions or without the channel, and the learned section says nothing waits only when both are empty', async () => {
    const empty = bridgeFor({ skills: [] });
    const { container } = render(
      <I18nProvider locale="en">
        <CuratorCards bridge={empty.bridge} />
      </I18nProvider>,
    );
    await waitFor(() => expect(called(empty.invoke, 'skills.curator')).toHaveLength(1));
    expect(container).toBeEmptyDOMElement();

    const both = bridgeFor({ skills: SEED, learn: { proposals: [] } });
    render(
      <I18nProvider locale="en">
        <LearnedSection bridge={both.bridge} />
      </I18nProvider>,
    );
    await screen.findByText('Unused skill: monthly-close');
    // The curator's count reaches the section one render later; on a slow runner that render can lag.
    await waitFor(() => expect(screen.queryByTestId('learn-empty')).toBeNull());
  });
});

function skills(botId: string | null, options: MockBridgeOptions, locale: Locale = 'en') {
  const { bridge, invoke } = bridgeFor(options);
  const user = userEvent.setup();
  render(
    <I18nProvider locale={locale}>
      <SkillsSection bridge={bridge} botId={botId} />
    </I18nProvider>,
  );
  return { user, invoke };
}

describe('skills list: stale marks, undo and the archive (P8-B4)', () => {
  it('marks skills unused for 2 weeks or a month', async () => {
    skills(null, { skills: SEED });
    const list = await screen.findByRole('list', { name: 'Skills' });
    expect(within(list).getByText('Not used for 2 weeks')).toBeInTheDocument();
    expect(within(list).getByText('Not used for a month')).toBeInTheDocument();
  });

  it('undo goes back one version, and is offered only after a change', async () => {
    const { user, invoke } = skills(null, { skills: SEED });
    const list = await screen.findByRole('list', { name: 'Skills' });
    const undo = within(list).getAllByRole('button', { name: 'Undo last change' });
    expect(undo).toHaveLength(1);
    await user.click(within(list).getByRole('button', { name: 'Undo last change' }));
    expect(called(invoke, 'skills.undo')[0]?.[1]).toEqual({ name: 'invoice', botId: null });
    expect(await screen.findByText('invoice is back to version 1.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Undo last change' })).toBeNull());
  });

  it('lists archived skills behind a disclosure and brings one back', async () => {
    const { user, invoke } = skills(null, { skills: SEED }, 'en');
    const list = await screen.findByRole('list', { name: 'Skills' });
    expect(within(list).queryByText('old-greeting')).toBeNull();
    await user.click(await screen.findByText('Archived skills (1)'));
    await user.click(screen.getByRole('button', { name: 'Bring back old-greeting' }));
    expect(called(invoke, 'skills.unarchive')[0]?.[1]).toEqual({ name: 'old-greeting', botId: null });
    expect(await screen.findByText('old-greeting is back in your skills.')).toBeInTheDocument();
    expect(await within(await screen.findByRole('list', { name: 'Skills' })).findByText('old-greeting')).toBeInTheDocument();
    expect(screen.queryByText(/Archived skills/)).toBeNull();
  });

  it('reads how idle a skill is strictly', () => {
    const base = { name: 'ok', description: 'x', origin: 'user', version: 1, uses: 0, lastUsed: null, botId: null };
    expect(readSkill({ ...base, idle: 'stale' })?.idle).toBe('stale');
    // An older main sends no idle: read as active.
    expect(readSkill(base)?.idle).toBe('active');
    expect(readSkill({ ...base, idle: 'gone' })).toBeNull();
  });
});
