import { useEffect, useId, useState } from 'react';
import type { MajarraBridge, OfferView } from '../bridge';
import { BotTitle } from '../bots/BotTitle';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { clockTime } from '../i18n/clock';
import { useNoticesShown } from '../shell/NoticeTray';
import { SuhailNote } from '../states/SuhailNote';
import { localDay, todayKey } from '../usage/format';
import { closeOffer, listOffers } from './api';

/** How often the window reads the open offers again. */
export const OFFERS_READ_EVERY_MS = 5 * 60_000;
/** At most this many cards at once. */
export const OFFERS_SHOWN = 3;
/** Later sets an offer aside for this long; then it comes back, if it is still open. */
export const OFFER_LATER_MS = 2 * 60 * 60_000;
const LATER_KEY = 'majarra.offers.later';

/** The offers set aside with Later, by key, with when each comes back (this window's storage). */
export function readLater(now: number = Date.now()): Record<string, number> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(LATER_KEY) ?? '{}');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const kept: Record<string, number> = {};
    for (const [key, until] of Object.entries(raw)) if (typeof until === 'number' && until > now) kept[key] = until;
    return kept;
  } catch {
    return {};
  }
}

function setLater(key: string, until: number): void {
  try {
    localStorage.setItem(LATER_KEY, JSON.stringify({ ...readLater(), [key]: until }));
  } catch {
    // Storage full or blocked: the offer simply comes back at the next read.
  }
}

/** The card's sentence: "{name}" is the offer's title. */
export function offerLine(offer: OfferView, now: Date = new Date()): { key: MessageKey; time: string } {
  if (offer.source === 'mail' || offer.at === null) return { key: 'offerMail', time: '' };
  const time = clockTime(Date.parse(offer.at));
  return { key: localDay(offer.at) === todayKey(now) ? 'offerCalendar' : 'offerCalendarTomorrow', time };
}

/** The draft a taken offer puts in a new chat. Nothing runs until the person sends it. */
export function offerDraft(offer: OfferView, t: (key: MessageKey) => string): string {
  const template = offer.source === 'mail' || offer.at === null ? t('offerDraftMail') : t('offerDraftCalendar');
  return fillTemplate(template, { title: offer.title, time: offer.at === null ? '' : clockTime(Date.parse(offer.at)) });
}

interface OfferNoticesProps {
  bridge: MajarraBridge;
  /** Put the draft in a new chat and show it. */
  onTake: (draft: string) => void;
}

/**
 * P12-G1: what is coming that Majarra offers to take, after every other notice.
 * Take it puts a draft in a new chat for the person to read, change and send; Not now sets it
 * aside for good, and Later (Dec 17 tidy-up) for two hours, after which it is offered again while it
 * is still open. None runs anything; Take it and Not now close it, so it is not offered again.
 */
export function OfferNotices({ bridge, onTake }: OfferNoticesProps) {
  const t = useT();
  const [offers, setOffers] = useState<readonly OfferView[]>([]);

  useEffect(() => {
    let live = true;
    const read = () =>
      void listOffers(bridge).then((list) => {
        const aside = readLater();
        if (live) setOffers(list.filter((o) => aside[o.key] === undefined));
      });
    read();
    const timer = setInterval(read, OFFERS_READ_EVERY_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [bridge]);

  /** Later: set aside for two hours, nothing sent to main; it comes back while it is still open. */
  const later = (offer: OfferView) => {
    setLater(offer.key, Date.now() + OFFER_LATER_MS);
    setOffers((list) => list.filter((o) => o.key !== offer.key));
  };

  const close = (offer: OfferView, taken: boolean) => {
    setOffers((list) => list.filter((o) => o.key !== offer.key));
    void closeOffer(bridge, offer.key, taken);
    if (taken) onTake(offerDraft(offer, t));
  };

  const hint = useId();
  const shown = useNoticesShown('offers', Math.min(offers.length, OFFERS_SHOWN));
  if (shown === 0) return null;
  return (
    <section className="offer-notices" aria-label={t('offerNoticesLabel')}>
      {offers.slice(0, shown).map((offer, at) => {
        const { key, time } = offerLine(offer);
        const hintId = `${hint}-${String(at)}`;
        return (
          <div key={offer.key} className="offer-notice" data-source={offer.source}>
            <SuhailNote
              tone="notice"
              icon={offer.source === 'mail' ? 'mail' : 'calendar'}
              action={
                <span className="notice-actions">
                  <button
                    type="button"
                    className="btn btn-small"
                    aria-label={fillTemplate(t('offerTakeLabel'), { name: offer.title })}
                    aria-describedby={hintId}
                    onClick={() => close(offer, true)}
                  >
                    {t('offerTake')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-quiet btn-small"
                    aria-label={fillTemplate(t('offerNotNowLabel'), { name: offer.title })}
                    onClick={() => close(offer, false)}
                  >
                    {t('offerNotNow')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-quiet btn-small"
                    aria-label={fillTemplate(t('offerLaterLabel'), { name: offer.title })}
                    onClick={() => later(offer)}
                  >
                    {t('offerLater')}
                  </button>
                </span>
              }
            >
              <p className="suhail-note-text">
                <BotTitle template={fillTemplate(t(key), { time })} name={offer.title} />
              </p>
              <p id={hintId} className="suhail-note-aside">
                {t('offerHint')}
              </p>
            </SuhailNote>
          </div>
        );
      })}
    </section>
  );
}
