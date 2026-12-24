/** The notices' tray: one at a time, the most pressing first, so it never takes the room the message box needs. */
import { describe, expect, it } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { createMockBridge, SAMPLE_THREADS, sampleOffers } from '../src/mockBridge';
import type { OfferView } from '../src/bridge';
import en from '../src/i18n/en.json';

const third: OfferView = { key: 'mail:third', source: 'mail', title: 'Rent is due', at: null };
const OFFERS = [...sampleOffers(new Date()), third];
const more = (n: number) => screen.queryByRole('button', { name: en.noticesMoreLabel.replace('{count}', String(n)) });
const takes = () => screen.queryAllByRole('button', { name: /^Take it, / });

/** The sample data also earned a moon, which stands before the offers: each test starts with it put away. */
async function setup() {
  const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual', offers: OFFERS });
  const { container } = render(<App bridge={bridge} />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: en.trophyDismiss }));
  return { bridge, container, user };
}

describe('the notices tray', () => {
  it('shows one offer and says how many more there are; the rest open and fold again', async () => {
    const { user } = await setup();
    await waitFor(() => expect(takes()).toHaveLength(1));
    const open = more(2) as HTMLElement;
    expect(open).toHaveAttribute('aria-expanded', 'false');
    await user.click(open);
    expect(takes()).toHaveLength(3);
    const fold = screen.getByRole('button', { name: en.noticesFewer });
    expect(fold).toHaveFocus();
    expect(fold).toHaveAttribute('aria-expanded', 'true');
    await user.click(fold);
    expect(takes()).toHaveLength(1);
  });

  it('puts the next one in place of the one answered, with the focus on it, until none is left', async () => {
    const { user, container } = await setup();
    await waitFor(() => expect(takes()).toHaveLength(1));
    const no = () => screen.getByRole('button', { name: /^Not now for / });
    const first = no().getAttribute('aria-label');
    await user.click(no());
    expect(no().getAttribute('aria-label')).not.toBe(first);
    expect(takes()[0]).toHaveFocus();
    await user.click(no());
    expect(more(1)).toBeNull();
    await user.click(no());
    expect(takes()).toHaveLength(0);
    expect(container.querySelector('.app-notices')).not.toBeVisible();
  });

  it('hands the focus to the message box with the draft it wrote, not to the next offer', async () => {
    const { user } = await setup();
    await waitFor(() => expect(takes()).toHaveLength(1));
    await user.click(takes()[0] as HTMLElement);
    await waitFor(() => expect(screen.getByRole('textbox', { name: en.chatPromptLabel })).toHaveFocus());
  });

  it('shows what needs the person, or went wrong, before any offer', async () => {
    const { bridge } = await setup();
    await waitFor(() => expect(takes()).toHaveLength(1));
    act(() => bridge.emitRoutineFired({ routineId: 'r1', name: 'Morning news', trigger: 'schedule', status: 'error', threadId: null, runId: null, at: new Date().toISOString() }));
    const routines = await screen.findByRole('region', { name: en.routineNoticesLabel });
    expect(within(routines).getByRole('alert')).toHaveTextContent('Morning news');
    expect(takes()).toHaveLength(0);
    expect(more(3)).toBeInTheDocument();
    // The newest of its kind comes first: it is the news.
    act(() => bridge.emitRoutineFired({ routineId: 'r2', name: 'Evening news', trigger: 'schedule', status: 'done', threadId: null, runId: null, at: new Date().toISOString() }));
    expect(within(routines).getAllByText(/news/)[0]).toHaveTextContent('Evening news');
    expect(more(4)).toBeInTheDocument();
  });

  it('leaves the focus where the person is writing', async () => {
    const { bridge, user } = await setup();
    await waitFor(() => expect(takes()).toHaveLength(1));
    const box = screen.getByRole('textbox', { name: en.chatPromptLabel });
    await user.type(box, 'Hello');
    act(() => bridge.emitRoutineFired({ routineId: 'r1', name: 'Morning news', trigger: 'schedule', status: 'done', threadId: null, runId: null, at: new Date().toISOString() }));
    expect(box).toHaveFocus();
  });
});
