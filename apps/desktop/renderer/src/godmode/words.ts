/** What God mode's screens say about a place, a time and an ending, in one wording. */
import type { GodModeCurrency } from '../bridge';
import type { GodModeTarget } from '../featureRequests';
import { fillTemplate } from '../galaxy/model';
import { APP_LANG, type MessageKey } from '../i18n';
import { clockTime } from '../i18n/clock';
import type { MachineView } from '../settings/machines';
import type { GodEnding } from './api';

type Say = (key: MessageKey) => string;

const DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

/** "14:20", or "Sat, 26 Dec, 14:20" when it is not today. */
export function whenWords(at: number, now = Date.now()): string {
  const time = clockTime(at);
  return new Date(at).toDateString() === new Date(now).toDateString() ? time : `${DAY.format(at)}, ${time}`;
}

/** "this PC", or the computer by its name, for the middle of a sentence. */
export function placeWords(target: GodModeTarget, machines: readonly MachineView[], t: Say): string {
  if (target.kind === 'pc') return t('godThisPc');
  return machines.find((m) => m.id === target.machineId)?.name ?? t('godPlaceGone');
}

export const moneyWords = (amount: number, currency: GodModeCurrency): string =>
  new Intl.NumberFormat(APP_LANG, { style: 'currency', currency, trailingZeroDisplay: 'stripIfInteger' }).format(amount);

export const ENDING_WORDS: Readonly<Record<GodEnding, MessageKey>> = {
  done: 'godEndDone',
  window: 'godEndWindow',
  person: 'godEndPerson',
  kill_switch: 'godEndStopAll',
  app_closed: 'godEndClosed',
  broken_seal: 'godEndSeal',
};

/** One or many, each with its own sentence. */
export const countWords = (n: number, one: MessageKey, many: MessageKey, t: Say): string => (n === 1 ? t(one) : fillTemplate(t(many), { n: String(n) }));

/** What a refused step was refused for, as main names it. Anything else is main's own sentence. */
const FLOOR_WORDS: Readonly<Record<string, MessageKey>> = {
  security_off: 'godWhySecurity',
  locked_app: 'godWhyLocked',
  credential: 'godWhyCredential',
  card_number: 'godWhyCard',
  trade: 'godWhyTrade',
  wipe: 'godWhyWipe',
  own_app: 'godWhyOwnApp',
};
export function refusalWords(why: string, t: Say): string {
  const key = Object.hasOwn(FLOOR_WORDS, why) ? FLOOR_WORDS[why] : undefined;
  return key === undefined ? why : t(key);
}
