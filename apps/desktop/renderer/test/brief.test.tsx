/**
 * P12-G4: the morning brief. Settings in Connections (off by default, a local time, "show now");
 * the card lists meetings, deadline mail and waiting jobs; "Plan my day" only puts a draft in a new
 * chat. Copy is read from the catalogue.
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BridgeChannel, BriefView, MajarraBridge } from '../src/bridge';
import { BriefCard, briefDraft } from '../src/brief/BriefCard';
import { BriefSection } from '../src/brief/BriefSection';
import { readBrief, readBriefSettings } from '../src/brief/api';
import { createMockBridge, sampleBrief } from '../src/mockBridge';
import en from '../src/i18n/en.json';

const NOW = new Date();
const BRIEF = sampleBrief(NOW);

function setup(today: BriefView | null = BRIEF, withSection = false) {
  const mock = createMockBridge({ brief: { today } });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  const onPlan = vi.fn();
  render(
    <>
      {withSection && <BriefSection bridge={bridge} />}
      <BriefCard bridge={bridge} onPlan={onPlan} />
    </>,
  );
  return { invoke, onPlan, user: userEvent.setup() };
}

describe('P12-G4 morning brief card', () => {
  it("lists today's meetings and deadline mail, and leaves the waiting jobs to the Needs you list beside it", async () => {
    setup();
    const card = await screen.findByRole('region', { name: en.briefCardTitle });
    expect(within(card).getAllByText('Weekly marketing sync')).toHaveLength(2);
    expect(within(card).getByText('Marketing plan meeting')).toBeInTheDocument();
    expect(within(card).getAllByText('Grant report due by Thursday')).toHaveLength(2);
    expect(BRIEF.waiting).toBe(1);
    expect(card).not.toHaveTextContent(/need you/i);
  });

  it('has no "look at these first" when only jobs wait', async () => {
    setup({ ...BRIEF, first: [{ kind: 'waiting', title: null, at: null }] });
    const card = await screen.findByRole('region', { name: en.briefCardTitle });
    expect(within(card).queryByText(en.briefFirst)).toBeNull();
  });

  it('Plan my day gives a draft to a new chat and sends nothing', async () => {
    const { invoke, onPlan, user } = setup();
    await user.click(await screen.findByRole('button', { name: en.briefPlan }));
    expect(onPlan).toHaveBeenCalledTimes(1);
    const draft = onPlan.mock.calls[0]?.[0] as string;
    expect(draft).toContain('"Weekly marketing sync"');
    expect(draft).toContain('"Grant report due by Thursday"');
    expect(draft).toContain("Don't send, book or change anything without asking me.");
    expect(invoke.mock.calls.some(([channel]) => channel === 'thread.send' || channel === 'thread.create')).toBe(false);
  });

  it('Fold leaves one line until Show, and stays folded for the same brief', async () => {
    window.localStorage.clear();
    const { user } = setup();
    await user.click(await screen.findByRole('button', { name: en.briefFold }));
    const card = screen.getByRole('region', { name: en.briefCardTitle });
    expect(within(card).queryByRole('button', { name: en.briefPlan })).toBeNull();
    expect(window.localStorage.getItem('majarra.brief.folded')).toBe(BRIEF.madeAt);
    // The button that replaced the pressed one takes the focus, so the keyboard keeps its place.
    expect(within(card).getByRole('button', { name: en.briefShow })).toHaveFocus();
    await user.click(within(card).getByRole('button', { name: en.briefShow }));
    expect(within(card).getByRole('button', { name: en.briefPlan })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: en.briefFold })).toHaveFocus();
    expect(window.localStorage.getItem('majarra.brief.folded')).toBeNull();
  });

  it("a reveal (Show today's brief, its notification) unfolds the card and moves the focus to it, once", async () => {
    window.localStorage.setItem('majarra.brief.folded', BRIEF.madeAt);
    const mock = createMockBridge({ brief: { today: BRIEF } });
    const onRevealed = vi.fn();
    render(
      <BriefCard bridge={mock} onPlan={vi.fn()} reveal onRevealed={onRevealed} />,
    );
    const plan = await screen.findByRole('button', { name: en.briefPlan });
    expect(plan).toBeInTheDocument();
    expect(screen.getByRole('region', { name: en.briefCardTitle })).toHaveFocus();
    expect(window.localStorage.getItem('majarra.brief.folded')).toBeNull();
    expect(onRevealed).toHaveBeenCalledTimes(1);
    window.localStorage.clear();
  });

  it('ends a long list on a whole line, and Show all gives the rest in place', async () => {
    const deadlines = ['One', 'Two', 'Three', 'Four', 'Five'];
    const { user } = setup({ ...BRIEF, deadlines });
    const card = await screen.findByRole('region', { name: en.briefCardTitle });
    expect(deadlines.map((d) => within(card).queryByText(d) !== null)).toEqual([true, true, true, false, false]);
    await user.click(within(card).getByRole('button', { name: en.briefAll, expanded: false }));
    for (const d of deadlines) expect(within(card).getByText(d)).toBeInTheDocument();
    const less = within(card).getByRole('button', { name: en.briefLess, expanded: true });
    expect(less).toHaveFocus();
    await user.click(less);
    expect(within(card).queryByText('Five')).toBeNull();
  });

  it('has no Show all while everything shows', async () => {
    setup();
    const card = await screen.findByRole('region', { name: en.briefCardTitle });
    expect(within(card).queryByRole('button', { name: en.briefAll })).toBeNull();
  });

  it('shows nothing before a brief is made', async () => {
    const { invoke } = setup(null);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('brief.get', {}));
    expect(screen.queryByRole('region', { name: en.briefCardTitle })).toBeNull();
  });

  it('asks to connect a calendar or Gmail when neither could be read', async () => {
    setup({ ...BRIEF, meetings: [], deadlines: [], messages: [], notes: [], first: [], calendar: false, mail: false, chat: false, notebook: false, waiting: 0 });
    const card = await screen.findByRole('region', { name: en.briefCardTitle });
    expect(within(card).getByText(en.briefNoApps)).toBeInTheDocument();
    expect(within(card).queryByText(en.briefMeetings)).toBeNull();
  });

  it('puts what matters first, then Slack messages and Notion pages (P12-G5)', async () => {
    const { onPlan, user } = setup();
    const card = await screen.findByRole('region', { name: en.briefCardTitle });
    const first = within(card).getAllByRole('list')[0];
    if (!first) throw new Error('no first list');
    const items = within(first).getAllByRole('listitem').map((li) => li.textContent);
    expect(items[0]).toMatch(/^Meeting at .+: Weekly marketing sync$/);
    expect(items[1]).toBe('Deadline in mail: Grant report due by Thursday');
    expect(within(card).getByText(en.briefMessages)).toBeInTheDocument();
    expect(within(card).getByText('Can you send the campaign numbers before the sync?')).toBeInTheDocument();
    expect(within(card).getByText('#marketing')).toBeInTheDocument();
    expect(within(card).getByText('Marketing sync: action items')).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: en.briefPlan }));
    const draft = onPlan.mock.calls[0]?.[0] as string;
    expect(draft).toContain('Slack messages to me: #marketing "Can you send the campaign numbers before the sync?".');
    expect(draft).toContain('Notion pages with action items: "Marketing sync: action items".');
  });

  it('reads a brief field by field and refuses one with an unknown first kind', () => {
    expect(readBrief(BRIEF)).toEqual(BRIEF);
    expect(readBrief({ ...BRIEF, first: [{ kind: 'urgent', title: 'x', at: null }] })).toBeNull();
    expect(readBrief({ ...BRIEF, messages: [{ where: null, text: '' }] })).toBeNull();
    expect(readBrief({ ...BRIEF, chat: undefined })).toBeNull();
  });

  it('shows the card with a button to plan the day', async () => {
    setup(BRIEF);
    const card = await screen.findByRole('region', { name: en.briefCardTitle });
    expect(within(card).getByRole('button', { name: en.briefPlan })).toBeInTheDocument();
  });
});

describe('P12-G4 morning brief settings', () => {
  it('is off by default; turning it on and setting a time saves both', async () => {
    const { invoke, user } = setup(null, true);
    const box = await screen.findByRole('switch', { name: en.briefOn });
    expect(box).not.toBeChecked();
    await user.click(box);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('brief.set', { enabled: true, time: '08:00' }));
    expect(await screen.findByText(en.briefSaved)).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: en.briefOn })).toBeChecked();
  });

  it("Show today's brief makes it now and the card appears", async () => {
    const { invoke, user } = setup(null, true);
    await user.click(await screen.findByRole('button', { name: en.briefNow }));
    expect(invoke).toHaveBeenCalledWith('brief.now', {});
    expect(await screen.findByRole('region', { name: en.briefCardTitle })).toBeInTheDocument();
    expect(screen.getByText(en.briefMade)).toBeInTheDocument();
  });
});

describe('P12-G4 brief reading', () => {
  it("Show today's brief hands over to Home once the brief is made (UX-10)", async () => {
    const mock = createMockBridge({ brief: { today: null } });
    const onShown = vi.fn();
    render(
      <BriefSection bridge={mock} onShown={onShown} />,
    );
    await userEvent.setup().click(await screen.findByRole('button', { name: en.briefNow }));
    await waitFor(() => expect(onShown).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(en.briefMade)).toBeNull();
  });

  it('reads settings and briefs strictly', () => {
    expect(readBriefSettings({ enabled: true, time: '07:30' })).toEqual({ enabled: true, time: '07:30' });
    expect(readBriefSettings({ enabled: true, time: '7:30' })).toBeNull();
    expect(readBriefSettings({ enabled: 'yes', time: '07:30' })).toBeNull();
    expect(readBrief(BRIEF)).toEqual(BRIEF);
    expect(readBrief({ ...BRIEF, waiting: -1 })).toBeNull();
    expect(readBrief({ ...BRIEF, meetings: [{ title: '', at: BRIEF.madeAt }] })).toBeNull();
    expect(readBrief({ ...BRIEF, day: 'today' })).toBeNull();
  });

  it('the draft leaves out parts with nothing in them', () => {
    const t = (key: keyof typeof en) => en[key];
    expect(briefDraft({ ...BRIEF, meetings: [], deadlines: [], messages: [], notes: [], waiting: 0 }, t)).toBe(
      "Help me plan today. Suggest an order for my day and what to prepare. Don't send, book or change anything without asking me.",
    );
  });
});
