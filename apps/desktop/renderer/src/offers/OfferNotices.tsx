import { useEffect, useState } from 'react';
import type { MajarraBridge, OfferView } from '../bridge';
import { BotTitle } from '../bots/BotTitle';
import { fillTemplate } from '../galaxy/model';
import { useLocale, useT, type Locale, type MessageKey } from '../i18n';
import { SuhailNote } from '../states/SuhailNote';
import { formatRunTime, localDay, todayKey } from '../usage/format';
import { closeOffer, listOffers } from './api';

/** How often the window reads the open offers again. */
export const OFFERS_READ_EVERY_MS = 5 * 60_000;
/** At most this many cards at once. */
export const OFFERS_SHOWN = 3;

/** The card's sentence: "{name}" is the offer's title. */
export function offerLine(offer: OfferView, locale: Locale, now: Date = new Date()): { key: MessageKey; time: string } {
  if (offer.source === 'mail' || offer.at === null) return { key: 'offerMail', time: '' };
  const time = formatRunTime(offer.at, locale);
  return { key: localDay(offer.at) === todayKey(now) ? 'offerCalendar' : 'offerCalendarTomorrow', time };
}

/** The draft a taken offer puts in a new chat. Nothing runs until the person sends it. */
export function offerDraft(offer: OfferView, t: (key: MessageKey) => string, locale: Locale): string {
  const template = offer.source === 'mail' || offer.at === null ? t('offerDraftMail') : t('offerDraftCalendar');
  return fillTemplate(template, { title: offer.title, time: offer.at === null ? '' : formatRunTime(offer.at, locale) });
}

interface OfferNoticesProps {
  bridge: MajarraBridge;
  /** Put the draft in a new chat and show it. */
  onTake: (draft: string) => void;
}

/**
 * P12-G1: what is coming that Majarra offers to take, said by Suhail beside the other notices.
 * Take it puts a draft in a new chat for the person to read, change and send; Not now sets it
 * aside. Neither runs anything, and an offer closed either way is not offered again.
 */
export function OfferNotices({ bridge, onTake }: OfferNoticesProps) {
  const t = useT();
  const locale = useLocale();
  const [offers, setOffers] = useState<readonly OfferView[]>([]);

  useEffect(() => {
    let live = true;
    const read = () =>
      void listOffers(bridge).then((list) => {
        if (live) setOffers(list);
      });
    read();
    const timer = setInterval(read, OFFERS_READ_EVERY_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [bridge]);

  const close = (offer: OfferView, taken: boolean) => {
    setOffers((list) => list.filter((o) => o.key !== offer.key));
    void closeOffer(bridge, offer.key, taken);
    if (taken) onTake(offerDraft(offer, t, locale));
  };

  if (offers.length === 0) return null;
  return (
    <section className="offer-notices" aria-label={t('offerNoticesLabel')}>
      {offers.slice(0, OFFERS_SHOWN).map((offer) => {
        const { key, time } = offerLine(offer, locale);
        return (
          <div key={offer.key} className="offer-notice" data-source={offer.source}>
            <SuhailNote
              action={
                <span className="offer-notice-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-small"
                    aria-label={fillTemplate(t('offerTakeLabel'), { name: offer.title })}
                    onClick={() => close(offer, true)}
                  >
                    {t('offerTake')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    aria-label={fillTemplate(t('offerNotNowLabel'), { name: offer.title })}
                    onClick={() => close(offer, false)}
                  >
                    {t('offerNotNow')}
                  </button>
                </span>
              }
            >
              <p className="suhail-note-text">
                <BotTitle template={fillTemplate(t(key), { time })} name={offer.title} />
              </p>
              <p className="suhail-note-aside">{t('offerHint')}</p>
            </SuhailNote>
          </div>
        );
      })}
    </section>
  );
}
