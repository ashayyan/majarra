/** The goal's own panel with God mode's steps: set aside, waiting their turn, skipped, and the questions it can end on. */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BridgeChannel, JobBlock, JobItemView, JobView, MajarraBridge, ThreadSummary } from '../src/bridge';
import { ChatView } from '../src/chat/ChatView';
import { jobStatusText } from '../src/jobs/JobPanel';
import { ResultCard } from '../src/chat/ResultCard';
import en from '../src/i18n/en.json';
import { readJobView } from '../src/jobs/api';
import { currentPosition } from '../src/jobs/tree';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import { pickChatMenu } from './chatMenuPick';

const THREAD = SAMPLE_THREADS[1] as ThreadSummary;
const AT = '2026-12-24T08:00:00.000Z';
const KEY = `ghp_${'a1B2'.repeat(9)}`;
const item = (position: number, over: Partial<JobItemView> = {}): JobItemView => ({
  position,
  title: `Step ${String(position + 1)}`,
  evidence: { kind: 'file', path: `out/${String(position)}.txt` },
  status: 'open',
  attempts: 0,
  lastFailure: null,
  proof: null,
  needs: [],
  pays: false,
  ...over,
});
const view = (over: Partial<JobView> = {}): JobView => ({
  id: 'job-1',
  threadId: THREAD.id,
  goal: 'Put the site online',
  status: 'running',
  budgetUsd: null,
  block: null,
  items: [],
  spentUsd: 0,
  spentEstimated: false,
  usage: { inputTokens: 0, outputTokens: 0, workMs: 0, runs: 0 },
  helpers: [],
  createdAt: AT,
  updatedAt: AT,
  ...over,
});
function open(jobs: JobView[], fail: Record<string, string> = {}) {
  const mock = createMockBridge({ threads: [THREAD], reply: 'manual', jobs, fail });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  render(<ChatView bridge={{ ...mock, invoke } as unknown as MajarraBridge} threadId={THREAD.id} />);
  return { invoke, user: userEvent.setup() };
}
const blocked = (block: JobBlock) => view({ status: 'blocked', block, items: [item(0)] });
const question = async () => within(await screen.findByRole('region', { name: en.jobHeading }));

describe('a goal with a step the person skipped', () => {
  const items = [item(0, { status: 'done', proof: 'there' }), item(1, { status: 'failed', lastFailure: 'You skipped this step' }), item(2, { status: 'done', proof: 'there' })];
  const counted = '2 of 3 steps proven, 1 skipped';

  it('never says that every step is proven', () => {
    const say = (job: JobView) => jobStatusText(job, (key) => en[key]);
    expect(say(view({ status: 'done', items }))).toBe(`Done: ${counted}`);
    expect(say(view({ items }))).toBe(counted);
    expect(say(view({ status: 'done', items: items.filter((i) => i.status === 'done') }))).toBe(en.jobStatusDone);
    render(<ResultCard bridge={null} job={view({ status: 'done', items })} />);
    expect(screen.getByText(counted)).toBeInTheDocument();
  });
});

describe('the steps', () => {
  const STEPS = [
    item(0, { parked: { kind: 'login', text: 'Sign in to the host' } }),
    item(1, { after: [0] }),
    item(2),
    item(3, { status: 'failed', lastFailure: 'You skipped this step' }),
  ];

  it('the one it works on is the first that waits for nothing', () => {
    expect(currentPosition(view({ items: STEPS }))).toBe(2);
    expect(currentPosition(view({ items: [STEPS[0], { ...STEPS[1] }] as JobItemView[] }))).toBe(-1);
  });

  it('says which step needs the person, which waits for another, and which was skipped', async () => {
    open([view({ items: STEPS })]);
    const list = await screen.findByRole('list', { name: en.jobStepsLabel });
    const rows = within(list).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent(en.jobItemNeedsYou);
    expect(rows[0]).toHaveTextContent('Sign in to the host');
    expect(rows[1]).toHaveTextContent('Waits for step 1');
    expect(rows[2]).toHaveTextContent(en.jobItemCurrent);
    expect(rows[3]).toHaveTextContent(en.godItemSkipped);
    expect(rows[3]).not.toHaveTextContent(en.jobItemFailed);
  });

  it('refuses a step set aside for a reason the app does not know', () => {
    expect(readJobView(view({ items: STEPS }))?.items[0]?.parked?.kind).toBe('login');
    expect(readJobView(view({ items: [item(0, { parked: { kind: 'magic', text: 'x' } as never })] }))).toBeNull();
  });
});

describe('the questions', () => {
  it('a secret goes to the vault and the goal goes on; the chat never has it', async () => {
    const { invoke, user } = open([blocked({ kind: 'secret', question: 'This step needs a key saved as "host-token".' })]);
    const panel = await question();
    await user.click(panel.getByRole('button', { name: 'Paste the secret for host-token' }));
    await user.paste('s3cret-value-1');
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('job.answer', { jobId: 'job-1', text: en.jobAnswerDefault }));
    expect(invoke).toHaveBeenCalledWith('secret.put', { label: 'host-token', value: 's3cret-value-1' });
    expect(document.body.innerHTML).not.toContain('s3cret-value-1');
  });

  it('a PC with no safe store says so, and the question stays', async () => {
    const { invoke, user } = open([blocked({ kind: 'secret', question: 'This step needs a key saved as "host-token".' })], { 'secret.put': 'SECRET_STORE_UNAVAILABLE' });
    const panel = await question();
    await user.click(panel.getByRole('button', { name: 'Paste the secret for host-token' }));
    await user.paste('s3cret-value-1');
    expect(await panel.findByRole('alert')).toHaveTextContent(en.connErrNoVault);
    expect(invoke).not.toHaveBeenCalledWith('job.answer', expect.anything());
  });

  it('when only parked steps are left it says where to settle them, and Continue needs no words', async () => {
    const { invoke, user } = open([blocked({ kind: 'parked', question: '2 steps wait for you.' })]);
    const panel = await question();
    expect(panel.getByText(en.godBlockParked)).toBeInTheDocument();
    await user.click(panel.getByRole('button', { name: en.jobContinue }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('job.answer', expect.objectContaining({ jobId: 'job-1' })));
  });

  it('after God mode ended it says what Continue means', async () => {
    open([blocked({ kind: 'god_over', question: 'God mode ended and the goal is not done.' })]);
    expect((await question()).getByText(en.godBlockOver)).toBeInTheDocument();
  });

  it('an answer that holds a key goes only with a yes', async () => {
    const { invoke, user } = open([blocked({ kind: 'decision', question: 'How do I push?' })]);
    const panel = await question();
    await user.type(panel.getByRole('textbox'), `Use ${KEY}`);
    await user.click(panel.getByRole('button', { name: en.jobContinue }));
    expect(await panel.findByText(en.godHeldTitle)).toBeInTheDocument();
    await user.click(panel.getByRole('button', { name: en.godSendAsIs }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('job.answer', expect.objectContaining({ secretOk: true })));
  });
});

describe('the start form', () => {
  it('sends the number of tries, and a key in the goal only with a yes', async () => {
    const { invoke, user } = open([]);
    await pickChatMenu(user, en.chatMore, en.jobStartOpen);
    const form = within(screen.getByRole('form', { name: en.jobStartTitle }));
    await user.type(form.getByRole('textbox', { name: en.jobGoalLabel }), `Push with ${KEY}`);
    await user.selectOptions(form.getByRole('combobox', { name: en.godTries }), '100 tries');
    await user.click(form.getByRole('button', { name: en.jobStart }));
    await user.click(await form.findByRole('button', { name: en.godSendAsIs }));
    await waitFor(() => expect(invoke).toHaveBeenLastCalledWith('job.start', { threadId: THREAD.id, goal: `Push with ${KEY}`, tries: 100, secretOk: true }));
  });
});
