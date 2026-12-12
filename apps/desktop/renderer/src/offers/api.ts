/**
 * P12-G1: offers over the bridge. Every call is checked and never throws. An offer's title is the
 * person's own calendar or mail: data, shown and quoted, never run.
 */
import { OFFER_SOURCES, type MajarraBridge, type OfferView } from '../bridge';

const KEY = /^(calendar|mail):[\x21-\x7e]{1,180}$/;
const TITLE_MAX = 120;
const OPEN_MAX = 10;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** One offer from main, field by field; anything off-shape is null. */
export function readOffer(raw: unknown): OfferView | null {
  if (!isRecord(raw)) return null;
  const { key, source, title, at } = raw;
  if (typeof key !== 'string' || !KEY.test(key)) return null;
  if (typeof source !== 'string' || !(OFFER_SOURCES as readonly string[]).includes(source)) return null;
  if (typeof title !== 'string' || title === '' || title.length > TITLE_MAX) return null;
  if (at !== null && (typeof at !== 'string' || Number.isNaN(Date.parse(at)))) return null;
  return { key, source: source as OfferView['source'], title, at };
}

async function answerOf(run: () => Promise<unknown>): Promise<unknown> {
  try {
    const answer = await run();
    return isRecord(answer) && answer.ok === true ? answer.data : null;
  } catch {
    return null;
  }
}

/** The open offers; an empty list when main cannot answer. */
export async function listOffers(bridge: MajarraBridge): Promise<OfferView[]> {
  const data = await answerOf(() => bridge.invoke('offers.list', {}));
  if (!isRecord(data) || !Array.isArray(data.offers)) return [];
  return data.offers
    .slice(0, OPEN_MAX)
    .map(readOffer)
    .filter((o): o is OfferView => o !== null);
}

/** Taken or set aside; main never offers it again. */
export async function closeOffer(bridge: MajarraBridge, key: string, taken: boolean): Promise<boolean> {
  const data = await answerOf(() => bridge.invoke('offers.close', { key, taken }));
  return isRecord(data) && data.closed === true;
}
