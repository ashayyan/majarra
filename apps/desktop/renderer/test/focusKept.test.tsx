import { describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import type { JobView } from '../src/bridge';
import { fillTemplate } from '../src/galaxy/model';
import { createMockBridge, SAMPLE_THREADS, type MockBridgeOptions } from '../src/mockBridge';
import en from '../src/i18n/en.json';

// A button that goes with what it did never leaves the keyboard at the top of the page.

const CHAT = SAMPLE_THREADS[0] as (typeof SAMPLE_THREADS)[number];
const GOAL = 'Put the new site online';
const NOW = '2026-12-24T08:00:00.000Z';
const job = (over: Partial<JobView> = {}): JobView => ({
  id: 'job-1',
  threadId: CHAT.id,
  goal: GOAL,
  status: 'blocked',
  budgetUsd: null,
  block: { kind: 'decision', question: 'Which name should the site have?' },
  items: [],
  spentUsd: 0,
  spentEstimated: false,
  usage: { inputTokens: 0, outputTokens: 0, workMs: 0, runs: 0 },
  helpers: [],
  createdAt: NOW,
  updatedAt: NOW,
  ...over,
});

async function chat(options: MockBridgeOptions = {}) {
  const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual', ...options });
  render(<App bridge={bridge} />);
  const user = userEvent.setup();
  await waitFor(() => expect(row()).not.toBeNull());
  await user.click(row() as HTMLElement);
  await screen.findByRole('heading', { level: 2, name: CHAT.title });
  return { bridge, user };
}
const row = () => document.querySelector<HTMLElement>(`.thread-pick[data-thread="${CHAT.id}"]`);
const box = () => screen.getByRole('textbox', { name: en.chatPromptLabel });
async function openPanel(user: ReturnType<typeof userEvent.setup>) {
  const toggle = document.querySelector<HTMLElement>('[data-panel-toggle]') as HTMLElement;
  if (toggle.getAttribute('aria-pressed') !== 'true') await user.click(toggle);
}
/** By the keyboard, as the person who needs the focus kept does it. */
async function press(user: ReturnType<typeof userEvent.setup>, button: HTMLElement) {
  button.focus();
  await user.keyboard('{Enter}');
  await waitFor(() => expect(button).not.toBeInTheDocument());
}
const goalHasFocus = () => waitFor(() => expect(screen.getByRole('heading', { name: GOAL })).toHaveFocus());

describe('the focus goes on from where a button was', () => {
  it('an answer sent to a goal: its heading', async () => {
    const { user } = await chat({ jobs: [job()] });
    await openPanel(user);
    await user.type(await screen.findByRole('textbox', { name: en.jobAnswerLabel }), 'Oasis Bakery');
    await press(user, screen.getByRole('button', { name: en.jobContinue }));
    await goalHasFocus();
  });

  it('a yes to a purchase: the heading of its goal', async () => {
    const { user } = await chat({ jobs: [job({ block: { kind: 'purchase', question: 'Book the room?', prepared: 'One night' } })] });
    await openPanel(user);
    await press(user, within(await screen.findByRole('region', { name: en.jobHeading })).getByRole('button', { name: en.jobPurchaseAllow }));
    await goalHasFocus();
  });

  it('a goal that is stopped: its heading', async () => {
    const { user } = await chat({ jobs: [job()] });
    await openPanel(user);
    await press(user, await screen.findByRole('button', { name: en.jobStop }));
    await goalHasFocus();
  });

  it('a key moved to the vault: the message box', async () => {
    const { user } = await chat();
    await user.click(box());
    await user.paste(`Push with ${['gh', 'p_'].join('')}${'a1B2'.repeat(9)}`);
    await user.keyboard('{Enter}');
    await user.clear(await screen.findByRole('textbox', { name: en.godKeyName }));
    await user.type(screen.getByRole('textbox', { name: en.godKeyName }), 'site-key');
    await press(user, screen.getByRole('button', { name: en.godKeyMove }));
    await waitFor(() => expect(box()).toHaveFocus());
    expect(box()).toHaveValue(`Push with ${fillTemplate(en.godKeyInDraft, { name: 'site-key' })}`);
  });

  it('a plan that is dropped: the message box', async () => {
    const { user } = await chat();
    await openPanel(user);
    await press(user, await screen.findByRole('button', { name: en.chatPlanDrop }));
    await press(user, screen.getByRole('button', { name: en.chatPlanDrop }));
    await waitFor(() => expect(box()).toHaveFocus());
  });

  it('a notice put away: the next one, and after the last the message box', async () => {
    const { user } = await chat();
    const other = SAMPLE_THREADS[1] as (typeof SAMPLE_THREADS)[number];
    await user.click(screen.getByRole('button', { name: fillTemplate(en.chatRowMore, { name: other.title }) }));
    await user.click(screen.getByRole('menuitem', { name: en.chatArchive }));
    const notice = await screen.findByRole('region', { name: en.chatGoneLabel });
    await press(user, within(notice).getByRole('button', { name: en.chatGoneDismiss }));
    await waitFor(() => expect(screen.getByRole('region', { name: en.trophyNoticeLabel })).toContainElement(document.activeElement as HTMLElement));
    await press(user, screen.getByRole('button', { name: en.trophyDismiss }));
    await waitFor(() => expect(box()).toHaveFocus());
  });

  it('but a press on the page itself takes the focus nowhere', async () => {
    const { user } = await chat({ jobs: [job()] });
    await openPanel(user);
    const stop = await screen.findByRole('button', { name: en.jobStop });
    stop.focus();
    stop.blur();
    await new Promise((done) => setTimeout(done, 10));
    stop.click();
    await waitFor(() => expect(stop).not.toBeInTheDocument());
    await new Promise((done) => setTimeout(done, 80));
    expect(document.body).toHaveFocus();
  });
});
