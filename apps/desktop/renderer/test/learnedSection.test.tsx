/** P8-F1: the "What Majarra learned" cards: Keep, Edit, Discard, and the review switch. */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BridgeChannel, LearnProposalView, MajarraBridge } from '../src/bridge';
import { I18nProvider, type Locale } from '../src/i18n';
import { LearnedSection } from '../src/settings/LearnedSection';
import { readLearnProposal, readLearnState } from '../src/settings/learn';
import { createMockBridge, type MockBridgeOptions } from '../src/mockBridge';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';

const WORDS = { ar, en } as const;

const fact: LearnProposalView = {
  id: 'p1',
  kind: 'memory',
  scope: 'user',
  botName: null,
  text: 'Likes the numbers first.',
  skillName: null,
  skillSteps: null,
  updatesSkill: false,
  threadId: 't1',
  createdAt: '2026-12-12T12:00:00.000Z',
  action: 'add',
  before: null,
  outside: false,
};
const botFact: LearnProposalView = { ...fact, id: 'p2', scope: 'bot', botName: 'Writer', text: 'Opens with a one-line summary.' };
const skill: LearnProposalView = {
  ...fact,
  id: 'p3',
  kind: 'skill',
  scope: null,
  botName: null,
  text: 'Draft the weekly update.',
  skillName: 'weekly-update',
  skillSteps: '1. Numbers.\n2. Bullets.',
};

function setup(learn: MockBridgeOptions['learn'] = { proposals: [fact, botFact, skill] }, locale: Locale = 'en', override?: Partial<Record<BridgeChannel, unknown>>) {
  const mock = createMockBridge({ learn });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) =>
    override && channel in override ? Promise.resolve(override[channel]) : mock.invoke(channel, payload as never),
  );
  const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  render(
    <I18nProvider locale={locale}>
      <LearnedSection bridge={bridge} />
    </I18nProvider>,
  );
  return { invoke, user: userEvent.setup() };
}

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('missing');
  return value;
}

const calls = (invoke: ReturnType<typeof vi.fn>, channel: string) => invoke.mock.calls.filter(([c]) => c === channel);

describe('P8-F1 settings: what Majarra learned', () => {
  for (const locale of ['en', 'ar'] as const) {
    it(`shows each suggestion with who it is for, review on by default (${locale})`, async () => {
      const t = WORDS[locale];
      setup(undefined, locale);
      const section = await screen.findByRole('region', { name: t.learnTitle });
      expect(within(section).getByRole('checkbox', { name: t.learnReview })).toBeChecked();
      const cards = within(section).getAllByTestId('learned-card');
      expect(cards).toHaveLength(3);
      expect(cards[0]).toHaveTextContent(t.learnAboutYou);
      expect(cards[1]).toHaveTextContent(t.learnForBot.replace('{name}', 'Writer'));
      expect(cards[2]).toHaveTextContent(t.learnSkillNew.replace('{name}', 'weekly-update'));
      expect(within(cards[2] as HTMLElement).getByText(t.learnShowSteps)).toBeInTheDocument();
    });
  }

  it('Keep sends only the id, removes the card and says so', async () => {
    const { invoke, user } = setup();
    const section = await screen.findByRole('region', { name: en.learnTitle });
    const [first] = within(section).getAllByTestId('learned-card');
    await user.click(within(first as HTMLElement).getByRole('button', { name: en.learnKeep }));
    await waitFor(() => expect(within(section).getAllByTestId('learned-card')).toHaveLength(2));
    expect(calls(invoke, 'learn.keep')[0]?.[1]).toEqual({ id: 'p1' });
    expect(within(section).getByRole('status')).toHaveTextContent(en.learnKept);
  });

  it('Edit keeps the person’s own wording; Escape backs out without a change', async () => {
    const { invoke, user } = setup();
    const section = await screen.findByRole('region', { name: en.learnTitle });
    const [first] = within(section).getAllByTestId('learned-card');
    const card = first as HTMLElement;
    await user.click(within(card).getByRole('button', { name: en.learnEdit }));
    await user.keyboard('{Escape}');
    expect(within(card).queryByRole('textbox')).toBeNull();
    expect(within(card).getByRole('button', { name: en.learnEdit })).toHaveFocus();
    await user.click(within(card).getByRole('button', { name: en.learnEdit }));
    const box = within(card).getByRole('textbox', { name: en.learnEditLabel });
    await user.clear(box);
    await user.click(within(card).getByRole('button', { name: en.learnKeepEdited }));
    expect(within(card).getByRole('alert')).toHaveTextContent(en.learnTextProblem);
    expect(calls(invoke, 'learn.keep')).toHaveLength(0);
    await user.type(box, 'Wants numbers first');
    await user.click(within(card).getByRole('button', { name: en.learnKeepEdited }));
    await waitFor(() => expect(calls(invoke, 'learn.keep')).toHaveLength(1));
    expect(calls(invoke, 'learn.keep')[0]?.[1]).toEqual({ id: 'p1', text: 'Wants numbers first' });
  });

  it('Discard drops the card and keeps nothing', async () => {
    const { invoke, user } = setup();
    const section = await screen.findByRole('region', { name: en.learnTitle });
    const cards = within(section).getAllByTestId('learned-card');
    await user.click(within(cards[2] as HTMLElement).getByRole('button', { name: en.learnDiscard }));
    await waitFor(() => expect(within(section).getAllByTestId('learned-card')).toHaveLength(2));
    expect(calls(invoke, 'learn.discard')[0]?.[1]).toEqual({ id: 'p3' });
    expect(calls(invoke, 'learn.keep')).toHaveLength(0);
    expect(within(section).getByRole('status')).toHaveTextContent(en.learnDiscarded);
  });

  it('turning the review off is saved, and an empty list says nothing is waiting', async () => {
    const { invoke, user } = setup({ proposals: [] });
    const section = await screen.findByRole('region', { name: en.learnTitle });
    expect(within(section).getByTestId('learn-empty')).toHaveTextContent(en.learnEmpty);
    await user.click(within(section).getByRole('checkbox', { name: en.learnReview }));
    await waitFor(() => expect(within(section).getByRole('checkbox', { name: en.learnReview })).not.toBeChecked());
    expect(calls(invoke, 'learn.setReview')[0]?.[1]).toEqual({ review: false });
  });

  it('says why a skill could not be kept and leaves the card', async () => {
    const { user } = setup(undefined, 'en', { 'learn.keep': { ok: true, data: { kept: false, problem: 'secret' } } });
    const section = await screen.findByRole('region', { name: en.learnTitle });
    const cards = within(section).getAllByTestId('learned-card');
    await user.click(within(cards[2] as HTMLElement).getByRole('button', { name: en.learnKeep }));
    await waitFor(() => expect(within(section).getByRole('alert')).toHaveTextContent(en.learnSkillSecret));
    expect(within(section).getAllByTestId('learned-card')).toHaveLength(3);
  });

  it('drops a skill whose steps no longer fit the tools available, and says so (P8-B3)', async () => {
    const { user } = setup(undefined, 'en', { 'learn.keep': { ok: true, data: { kept: false, problem: 'replay' } } });
    const section = await screen.findByRole('region', { name: en.learnTitle });
    const cards = within(section).getAllByTestId('learned-card');
    await user.click(within(cards[2] as HTMLElement).getByRole('button', { name: en.learnKeep }));
    await waitFor(() => expect(within(section).getByRole('alert')).toHaveTextContent(en.learnSkillReplayFailed));
    expect(within(section).getAllByTestId('learned-card')).toHaveLength(2);
  });

  for (const locale of ['en', 'ar'] as const) {
    it(`shows a checked sign on a skill, not on a memory (${locale})`, async () => {
      setup({ proposals: [fact, skill] }, locale);
      const words = WORDS[locale];
      const section = await screen.findByRole('region', { name: words.learnTitle });
      const [factCard, skillCard] = within(section).getAllByTestId('learned-card');
      expect(within(must(skillCard)).getByText(words.learnSkillChecked)).toBeInTheDocument();
      expect(within(must(factCard)).queryByText(words.learnSkillChecked)).toBeNull();
    });
  }

  it('marks a skill that replaces one already kept', async () => {
    setup({ proposals: [{ ...skill, updatesSkill: true }] });
    const section = await screen.findByRole('region', { name: en.learnTitle });
    expect(within(section).getByTestId('learned-card')).toHaveTextContent(en.learnSkillUpdate.replace('{name}', 'weekly-update'));
  });

  it('hides itself without the channel, and offers a retry on a bad answer', async () => {
    const { user } = setup(undefined, 'en', { 'learn.list': { ok: true, data: { review: true } } });
    expect(await screen.findByText(en.learnLoadFailed)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.connRetry }));
  });
});

describe('learn readers', () => {
  it('reads a proposal strictly', () => {
    expect(readLearnProposal(fact)).toEqual(fact);
    expect(readLearnProposal(skill)).toEqual(skill);
    expect(readLearnProposal({ ...fact, kind: 'rule' })).toBeNull();
    expect(readLearnProposal({ ...fact, skillSteps: 'x' })).toBeNull();
    expect(readLearnProposal({ ...fact, extra: 1 })).toBeNull();
    expect(readLearnProposal({ ...skill, skillName: null })).toBeNull();
    expect(readLearnState({ review: true, proposals: [fact, { ...fact, text: '' }] })).toBeNull();
    expect(readLearnState({ review: false, proposals: [] })).toEqual({ review: false, proposals: [] });
  });
});

describe('P8-B1: suggestions from a bot\'s memory tool', () => {
  it('shows what a replace changes, what an archive stops, and marks outside content', async () => {
    const replace: LearnProposalView = { ...fact, id: 'r1', action: 'replace', before: 'Works at Aramco', text: 'Works at SABIC', outside: true };
    const archive: LearnProposalView = { ...fact, id: 'r2', action: 'archive', before: 'Training for a marathon', text: 'Training for a marathon' };
    setup({ proposals: [replace, archive] });
    const cards = await screen.findAllByTestId('learned-card');
    expect(within(cards[0] as HTMLElement).getByText('Replaces: Works at Aramco')).toBeInTheDocument();
    expect(within(cards[0] as HTMLElement).getByText(/read outside content/)).toBeInTheDocument();
    expect(within(cards[1] as HTMLElement).getByText(/Stop reading this in every chat/)).toBeInTheDocument();
    // An archive keeps the fact as it is: there is nothing to reword.
    expect(within(cards[1] as HTMLElement).queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('reads the new fields and refuses an unknown action', () => {
    expect(readLearnProposal({ ...fact, action: 'replace', before: 'Old', outside: true })).not.toBeNull();
    expect(readLearnProposal({ ...fact, action: 'delete' })).toBeNull();
    expect(readLearnProposal({ ...fact, outside: 'no' })).toBeNull();
  });
});
