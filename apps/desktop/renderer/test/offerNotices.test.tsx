/**
 * P12-G1: offers for what is coming. Take it puts a draft in a new chat (nothing runs); Not now
 * sets it aside; either way main is told so it is not offered again. English and Arabic.
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BridgeChannel, MajarraBridge, OfferView } from '../src/bridge';
import { I18nProvider, type Locale } from '../src/i18n';
import { OFFER_LATER_MS, OfferNotices, offerDraft, offerLine, OFFERS_SHOWN, readLater } from '../src/offers/OfferNotices';
import { readOffer } from '../src/offers/api';
import { createMockBridge, sampleOffers } from '../src/mockBridge';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';

const NOW = new Date();
const OFFERS = sampleOffers(NOW);

function setup(offers: readonly OfferView[] = OFFERS, locale: Locale = 'en') {
  const mock = createMockBridge({ offers });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  const onTake = vi.fn();
  render(
    <I18nProvider locale={locale}>
      <OfferNotices bridge={bridge} onTake={onTake} />
    </I18nProvider>,
  );
  return { invoke, onTake, user: userEvent.setup() };
}

describe('P12-G1 offer notices', () => {
  it('shows a meeting and a mail with Take it and Not now, and a line that nothing runs', async () => {
    setup();
    const region = await screen.findByRole('region', { name: 'Offers for what is coming' });
    expect(within(region).getByText('Weekly marketing sync')).toBeInTheDocument();
    expect(within(region).getByText('Grant report due by Thursday')).toBeInTheDocument();
    expect(within(region).getAllByText("I'll put a draft in a new chat. Nothing runs until you send it.")).toHaveLength(2);
    expect(within(region).getByRole('button', { name: 'Take Weekly marketing sync' })).toBeInTheDocument();
    expect(within(region).getByRole('button', { name: 'Not now for Grant report due by Thursday' })).toBeInTheDocument();
  });

  it('Take it gives a draft to a new chat and closes the offer as taken; it never sends', async () => {
    const { invoke, onTake, user } = setup();
    await user.click(await screen.findByRole('button', { name: 'Take Grant report due by Thursday' }));
    expect(onTake).toHaveBeenCalledWith(
      'Help me with the mail "Grant report due by Thursday". Tell me what it asks for and by when, and draft a reply for me to check. Don\'t send anything without asking me.',
    );
    expect(invoke).toHaveBeenCalledWith('offers.close', { key: 'mail:sample-report', taken: true });
    expect(invoke.mock.calls.some(([channel]) => channel === 'thread.send' || channel === 'thread.create')).toBe(false);
    await waitFor(() => expect(screen.queryByText('Grant report due by Thursday')).toBeNull());
  });

  it('Not now closes it without a draft', async () => {
    const { invoke, onTake, user } = setup();
    await user.click(await screen.findByRole('button', { name: 'Not now for Weekly marketing sync' }));
    expect(onTake).not.toHaveBeenCalled();
    expect(invoke).toHaveBeenCalledWith('offers.close', { key: expect.stringMatching(/^calendar:sample-sync@/), taken: false });
    await waitFor(() => expect(screen.queryByText('Weekly marketing sync')).toBeNull());
  });

  it('Later sets it aside without closing it, and it comes back two hours on (Dec 17 tidy-up)', async () => {
    const { invoke, onTake, user } = setup();
    await user.click(await screen.findByRole('button', { name: 'Remind me about Weekly marketing sync later' }));
    expect(onTake).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalledWith('offers.close', expect.anything());
    await waitFor(() => expect(screen.queryByText('Weekly marketing sync')).toBeNull());
    const aside = readLater();
    const until = Object.values(aside)[0] ?? 0;
    expect(Object.keys(aside)).toEqual([expect.stringMatching(/^calendar:sample-sync@/)]);
    expect(until - Date.now()).toBeGreaterThan(OFFER_LATER_MS - 5_000);
    expect(readLater(until + 1)).toEqual({});
  });

  it('shows nothing with no offers', async () => {
    const { invoke } = setup([]);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('offers.list', {}));
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('shows at most three', async () => {
    const many: OfferView[] = Array.from({ length: 5 }, (_, i) => ({ key: `mail:m${i}`, source: 'mail', title: `Mail ${i}`, at: null }));
    setup(many);
    const region = await screen.findByRole('region', { name: 'Offers for what is coming' });
    expect(within(region).getAllByRole('button', { name: /^Take / })).toHaveLength(OFFERS_SHOWN);
  });

  it('says it in Arabic', async () => {
    setup(OFFERS, 'ar');
    const region = await screen.findByRole('region', { name: ar.offerNoticesLabel });
    expect(within(region).getAllByRole('button', { name: new RegExp(`^${ar.offerTake.slice(0, 3)}`) }).length).toBeGreaterThan(0);
  });
});

describe('P12-G1 offer words', () => {
  const t = (key: keyof typeof en) => en[key];
  it('a meeting today, tomorrow, and a mail', () => {
    const today = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate(), 12, 0);
    const meeting: OfferView = { key: 'calendar:x@y', source: 'calendar', title: 'Sync', at: new Date(today.getTime() + 60 * 60_000).toISOString() };
    expect(offerLine(meeting, 'en', today)).toEqual({ key: 'offerCalendar', time: '13:00' });
    const tomorrow = { ...meeting, at: new Date(today.getTime() + 24 * 60 * 60_000).toISOString() };
    expect(offerLine(tomorrow, 'en', today).key).toBe('offerCalendarTomorrow');
    expect(offerLine({ ...meeting, source: 'mail', at: null }, 'en').key).toBe('offerMail');
    expect(offerDraft(meeting, t, 'en')).toBe(
      'Help me get ready for my meeting "Sync" at 13:00. Gather what I need from my connected apps and draft short notes. Don\'t send, book or change anything without asking me.',
    );
  });

  it('reads offers strictly', () => {
    expect(readOffer({ key: 'mail:a', source: 'mail', title: 'x', at: null })).not.toBeNull();
    expect(readOffer({ key: 'mail:a b', source: 'mail', title: 'x', at: null })).toBeNull();
    expect(readOffer({ key: 'mail:a', source: 'web', title: 'x', at: null })).toBeNull();
    expect(readOffer({ key: 'mail:a', source: 'mail', title: '', at: null })).toBeNull();
    expect(readOffer({ key: 'mail:a', source: 'mail', title: 'x', at: 'soon' })).toBeNull();
  });
});
