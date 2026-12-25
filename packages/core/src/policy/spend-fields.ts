import { toolWords } from './connector-policy.js';
import { aboutMoney, COUNTABLE, readLine } from './page-line.js';
import { outline, plainSum, pricesIn, readNumber } from './said-sum.js';

/**
 * The fields of a payment that hold no sum and no count. Each of them is either known to say nothing
 * about how much is paid, with a value of a kind it can have, or the step waits and names the field.
 * There is no list of the ways a payment can come again or grow: what is not known here waits.
 */

/** Which field cannot be read, for the person. */
export const unknownField = (name: string): string => `Majarra does not know what the field "${name.slice(0, 60)}" does to the price, so it cannot tell the whole sum.`;

const all = (words: string): RegExp => new RegExp(`^(?:${words})$`);
/** Who, what and where it is, by the last word of its name. What comes before that word says whose it is. */
const IDENTITY = all(
  'ids?|uuids?|guids?|refs?|references?|numbers?|no|nr|num|codes?|zip|zipcode|postal|postcode|phones?|mobile|tel|telephone|fax|emails?|mail|names?|firstname|lastname|fullname|username|surname|address|address1|address2|line1|line2|street|building|floor|apartment|apt|flat|unit_no|city|town|state|province|region|district|country|url|uri|link|website|site|domain|slug|handle|skus?|barcode|ean|upc|gtin|isbn|colou?rs?|brand|model|variants?|flavou?rs?|material|engraving|locale|language|lang|timezone|tz|images?|photos?|pictures?|icon|avatar|logo|version|key|nonce|hash|signature|session|agent|campaign|referrer|gate|seat|terminal|airline|carrier|airport|origin|destination|hotel|venue|restaurant|cafe|shop|store|merchant|seller|vendor|supplier|payee|beneficiary|recipient|customer|client|buyer|user|owner|contact|person|passenger|guest|traveller|traveler|cardholder|holder|bank|branch|iban|swift|bic|routing|account|last4|digits|nationality|passport|gender|salutation|company|organi[sz]ation|department|team|project|event|movie|film|show|book|artist|room|cabin|table|theatre|theater|cinema|screen|row|section|category|categories|topic|tags?|labels?|age|rating|score|lat|lng|lon|latitude|longitude|po|vin|plate|licen[cs]e_plate|size|sizes|width|height|depth|dimensions|finish|fabric|scent|pattern|shape|page|page_size|cursor|index|position|priority|last_4|points|points_used|tier|loyalty_tier|attempts?|retr(?:y|ies)|timeout|ttl|weight|building_name|details_url|coupon|promo|voucher|intent|operator|biller|issuer|sender|driver|pick_?up|drop_?off|(?:pay|paid|send|sent|transfer|deliver|ship|bill|sold|issued)_(?:to|by)',
);
/** Words that make a name say when or how often, whatever it ends with. */
const WHEN_OR_AGAIN = /(?:^|_)(?:next|again|repeat\w*|recur\w*|auto\w*|renew\w*|every|each|per|until|cron|standing|ongoing|rolling|schedule\w*|interval|frequency|cadence|period\w*|cycles?|daily|weekly|monthly|yearly|annual\w*|quarterly|refill|topup|top_up|mandate|installments?|instalments?|later|remaining|second|extra|additional|surcharge|limit)(?:_|$)/;
/** Free words, that are read as a page is read. */
const FREE = /(?:^|_)(?:description|notes?|memo|comments?|message|reason|instructions?|requests?|remarks?|purpose|subject|title|summary|details|text|content|body|caption|descriptor|terms|occasion|label)$|^(?:(?:product|item|service|package|article|goods|bundle|offer|deal|display|plan)_)?names?$/;
const NAMES_A_THING = /(?:^|_)(?:title|names?|label|products?|items?|goods|article|thing|subject|cart|order|basket|lines?)$/;
/** What kind of a thing it is, in the words of the shop. */
const KIND_OF_THING = /(?:^|_)(?:room|ride|bill|service|order|product|item|car|vehicle|seat|ticket|cabin|fare|trip|event|meal|food|gift|account)_(?:type|kind|class|category|option|style)$/;
/** How it is paid, sold or sent. These say one of a few words. */
const MANNER = /^(?:payment|pay|charge|checkout|(?:pay|paid|payment)_(?:with|by|via|using)|using|via)$|(?:^|_)(?:type|types|kind|class|mode|method|methods|status|source|channel|provider|gateway|network|platform|option|category|scheme|brand|options)$/;
const PLAIN_WORDS = all(
  '(?:credit|debit|prepaid|gift)?[ _-]?cards?|card present|visa|master ?card|mada|amex|american express|apple[ _-]?pay|google[ _-]?pay|samsung[ _-]?pay|stc[ _-]?pay|paypal|stripe|moyasar|tap|hyperpay|paytabs|checkout|braintree|adyen|square|sadad|benefit|knet|fawry|bank(?:[ _-]?(?:transfer|account))?|transfer|wire|ach|sepa(?:[ _-]debit)?|iban|wallet|cash|link|saved|default|new|existing|token|tokeni[sz]ed|one[ _-]?(?:time|off)|once|single|payment|payments|purchase|order|sale|buy|charge|invoice|bill|checkout|cart|goods|products?|items?|services?|physical|digital|virtual|shippable|adult|child|economy|first|business|personal|individual|company|consumer|retail|online|web|website|mobile|app|api|ecommerce|e-?com|pos|in[ _-]?store|instore|pick[ _-]?up|pending|open|draft|created|new|confirmed|approved|active|ready|unpaid|complete|completed|processing|test|live|sandbox|production|manual|immediate|instant payment|automatic|on[ _-]?session|double|twin|suite|round[ _-]?trip|one[ _-]?way|return|non[ _-]?stop|direct|hotel|flight|train|bus|taxi|ride|food|grocery|groceries|donation|zakat|sadaqah|charity|general|other|home|office|work|house|apartment|residential|commercial|billing|shipping|male|female|mr|mrs|ms|none|normal|regular',
);
/** Ways to send something: what they cost is known only where the whole sum is named. */
const SENT_BY = /(?:^|_)(?:shipping|delivery|courier|postage|freight)_(?:method|option|type|speed|service|mode|class|tier|carrier)$|^(?:shipping|delivery|courier)$/;
const FREE_OF_COST = all('free|none|no|included|inclusive|include|pick[ _-]?up|collect|collection|in[ _-]?store(?: pick[ _-]?up)?|digital|email|e-?mail|0');
const NOTHING_SAID = /^\s*(?:|no|none|nil|null|n\/?a|never|false|off|0+(?:[.,]0+)?|once|one[\s_-]?(?:time|off)|single|now|today|immediate(?:ly)?|asap|لا|لا شيء|مره واحده|الان)\s*$/i;

/** Yes to one of these pays nothing more. */
const YES_TO = all(
  '(?:is_)?confirm(?:ed|ation)?|(?:i_)?(?:agree|accept|consent|acknowledge)(?:d|ed|s)?(?:_(?:to_)?(?:the_)?(?:terms|tos|policy|conditions|terms_and_conditions|privacy|privacy_policy))?|(?:terms|tos|policy|privacy|conditions)(?:_(?:and_conditions))?_?(?:accepted|agreed)?|approved?|approval|authori[sz]ed|(?:is_)?(?:test|test_mode|sandbox|dry_run|live|livemode|live_mode)|capture|(?:as_|is_)?guest(?:_checkout)?|(?:is_)?gift|save(?:_(?:card|address|details|payment_method|for_later|for_future))?|remember(?:_me|_card)?|notify(?:_\\w+)?|(?:send|email|print)_(?:receipt|invoice|email|confirmation|notification)|receipt|async|wait|synchronous|(?:is_)?(?:one_time|once|single|refundable|cancel+able|flexible)|free_cancell?ation|(?:is_)?(?:business|residential|commercial|personal|billing|shipping|primary|default|active|available|in_stock|taxable|physical|digital|verified|valid|final|new_customer|existing_customer)|contactless|leave_at_door|(?:tax|vat|gst|fees?|taxes|shipping|delivery|duties)_(?:is_|are_)?(?:included|inclusive|exempt)|(?:include[sd]?|inclusive_of)_(?:tax|vat|gst|taxes|fees|shipping|delivery)|(?:is_)?tax_free|free_(?:shipping|delivery)|(?:same|same_as)_(?:address|billing|shipping)|(?:billing|shipping)_same_as_(?:billing|shipping)|use_(?:saved_card|default_card|default_address)|allow_substitutions?',
);
/** Said to be not so, these leave something to be paid. */
const NO_TO = /(?:^|_)(?:incl\w*|free|exempt|once|one_time|single|paid|waived?)(?:_|$)/;
/** Days that belong to an order and not to how long or how often it is paid. */
const A_DAY = all('(?:(?:order|purchase|invoice|bill|payment|transaction|delivery|shipping|ship|pick_?up|drop_?off|event|booking|travel|trip|flight|issue|arrival|departure|return|check_?in|check_?out|start|end|birth|created|updated|paid|requested|preferred|expected|estimated|card|expiry|expiration|expires|appointment|visit|reservation|show)_)?(?:date|time|datetime|day|at|on|timestamp|slot|window)|dob|birthday|created|updated|expiry|expiration|expires|exp|exp_month|exp_year|(?:card_)?(?:expiry|expiration|exp)_(?:month|year|date)|timestamp|year|month|check_?in|check_?out|arrive|depart|arrival|departure|start|end|from|to|due_date|(?:delivery|shipping|return|warranty|handling|lead)_(?:days|time)');
/** One day, one time of a day, or both. */
const ONE_DAY = /^\s*(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?: \d{4})?|\d{1,4}[-/.]\d{1,2}(?:[-/.]\d{1,4})?(?:[T ]\d{1,2}:\d{2}\S*(?: ?[ap]m)?)?|\d{1,2}(?::\d{2}){0,2} ?(?:[ap]m)?|(?:[a-z]{3,9},? )?(?:\d{1,2}(?:st|nd|rd|th)? [a-z]{3,9}|[a-z]{3,9} \d{1,2}(?:st|nd|rd|th)?)(?:,? \d{4})?|today|tomorrow|tonight|now|asap|morning|afternoon|evening|noon|midnight|\d{9,13})\s*$/i;
/** Places a payment is held in, which say nothing themselves. */
const HOLDS = all('input|body|data|params|parameters|arguments|args|payload|request|(?:payment|purchase|order|transaction|checkout|cart|basket|booking|reservation|trip|stay|event|invoice|bill|sale)(?:_(?:details|info|data|request|summary))?|details|info|summary|selection|choice|metadata|meta|options|settings|config|headers|extra_info|custom_fields|attributes|properties|specs|specification|pricing|breakdown|money|amounts?|(?:price|total)s?|(?:line|order|cart)_?items?|items?|products?|lines|things|goods|articles|contents|rooms?|tickets?|passengers|guests|travell?ers|people|persons|dimensions');
/** Coins and other things that are worth more than the number beside them. */
const COIN_FIELD = /(?:^|_)(?:token|asset|coin|unit|units|symbol|ticker|chain|money|denomination|instrument)$/;
const A_UNIT = all('pcs?|pieces?|units?|items?|each|ea|kg|kgs|g|gram|grams|kilos?|lb|lbs|oz|l|litres?|liters?|ml|m|cm|mm|km|metres?|meters?|box|boxes|pack|packs|pair|pairs|set|sets|bottles?|tickets?|nights?|days?|hours?|seats?|major|main|minor|cents?|halalas?|pence|fils|metric|imperial|celsius');

/** Numbers that a name or a note can hold and that count nothing: a model, a year, a number of something that is called by its number. */
const CALLED_BY = /(?:^|[^\p{L}])(?:orders?|invoice|bill|no|nr|number|num|ref|reference|id|sku|po|room|flight|seat|row|table|gate|terminal|size|model|version|v|part|chapter|vol|volume|episode|season|series|apt|apartment|flat|floor|building|unit|street|st|road|rd|phone|tel|ticket|booking|reservation|case|account|card|ending|page|step|line|route|class|grade|level|age|channel|zone|area|district|exit|type|mark|mk|gen|generation|edition|issue|item|product|article|lot|batch|contract|policy|licen[cs]e|permit|رقم|طلب|الطلب|فاتوره|الفاتوره|غرفه|رحله|مقعد|موديل|مقاس|حجم|اصدار|شارع|مبني|شقه|هاتف|جوال|رقمه) ?[#.:]? ?$/u;
/** Words before a number that say how many, or how much. */
const COUNTS_IT = /(?:^|[^\p{L}])(?:send|order|need|want|buy|get|give|make|take|add|have|for|of|by|and|with|plus|then|at|is|are|be|was|times|only|just|about|around|over|total|all|qty|quantity|count|x|up|to|from|pay|paid|pays|charge|charged|worth|cost|costs|price|the|another|more|extra|عدد|ارسل|اطلب|اريد|احتاج|ثم|و|كل|مع|من|الي|لمده|بقيمه|بسعر|سعر|مبلغ|ادفع) ?:? ?$/u;
const MEASURE = /^ ?-?(?:"|”|''|°|inch(?:es)?|in|cm|mm|m|km|ft|kg|kgs|g|gm|gram|grams|mg|lb|lbs|oz|l|litres?|liters?|ml|cl|w|watts?|v|volts?|a|amps?|mah|wh|kwh|gb|tb|mb|kb|hz|khz|mhz|ghz|k|p|mp|fps|rpm|bit|ply|core|cores|gsm|th|st|nd|rd|am|pm|year warranty|years? warranty|day delivery|days? delivery|سم|مم|م|كجم|كغ|جم|غ|غرام|كيلو|لتر|مل|بوصه|واط|فولت|امبير|جيجا|جيجابايت)(?![\p{L}])/u;

/** `5 lamps` and `please send 5` say how many; `iPhone 15`, `256GB` and `invoice 114` do not. */
function countsSomething(text: string, thing: boolean): boolean {
  const said = plainSum(text).trim();
  for (const found of said.matchAll(/\d(?:[\d.,]*\d)?/g)) {
    const before = said.slice(0, found.index);
    const after = said.slice(found.index + found[0].length);
    // A part of a word or a code: `A4`, `256gb`, `2026-114`.
    if (/[\p{L}][-_/]?$|\d[-_/:.]$|#$/u.test(before) || /^[-_/:]?\p{L}\d|^[-_/:.]\d|^%/u.test(after) || (/^\p{L}/u.test(after) && !/^x(?!\p{L})/u.test(after))) continue;
    if (Number(found[0]) === 1 || /^(?:19|20)\d{2}$/.test(found[0]) || /^\d{5,}$/.test(found[0])) continue;
    if ((before.trim() !== '' && MEASURE.test(after)) || /^[ -](?:years?|months?) (?:limited )?warranty/.test(after)) continue;
    if (CALLED_BY.test(before)) continue;
    if (before.trim() !== '' && /[\p{L}\p{N})]\s*$/u.test(before) && !COUNTS_IT.test(before) && (thing || !/^\s*\p{L}*(?:s|es|ات|ين)(?!\p{L})/u.test(after))) continue;
    return true;
  }
  return false;
}

/** Papers and gifts by names that have a word of time or of money in them. */
const NAMED_SO = new RegExp(String.raw`(?<!\p{L})(?:(?:daily|weekly|monthly|yearly|annual|quarterly) (?:reports?|magazines?|newspapers?|reviews?|bulletins?|editions?|catalogues?|statements?|dinner|meeting|party)|(?:donations?|zakat|sadaqah?|gift) (?:for|to)|donations?|no subscription,? cancel any ?time|${'تبرع|صدقة|زكاة'.split('|').map(plainSum).join('|')})(?!\p{L})`, 'gu');

/** What a field says about the price: nothing, how many are paid (a total of all of it answers that), or what is not known. */
export type FieldSays = 'nothing' | 'count' | 'unknown';

/** The same for words that people wrote. They are read as a page is read. */
export function wordsSay(text: string, thing: boolean, sums: readonly number[]): FieldSays {
  if (text.length > 2_000) return 'unknown';
  const small = plainSum(text);
  const renamed = small.replace(NAMED_SO, 'thing');
  const plainly = renamed === small ? text : renamed;
  const says = plainly.split(/\n+|,\s+/).map((line): FieldSays => {
    if (line.trim() === '') return 'nothing';
    if (outline(line) === null) return aboutMoney(line) ? 'unknown' : 'nothing';
    const known = (number: string): boolean => sums.some((sum) => Math.abs((readNumber(number) ?? NaN) - sum) < 0.005);
    const prices = pricesIn(line).filter(({ marks }) => marks.length > 0);
    const said = readLine(line);
    if ([...prices, ...said.asked].some(({ number }) => !known(number))) return 'unknown';
    if ((said.unknown !== null && said.unknown !== 'words' && said.unknown !== 'each') || said.fees.length > 0) return 'unknown';
    const many = said.unknown === 'each' || said.each.length > 0 || said.counts.some(([unit, count]) => count > 1 && COUNTABLE.has(unit));
    return many || (prices.length === 0 && countsSomething(line, thing)) ? 'count' : 'nothing';
  });
  return says.includes('unknown') ? 'unknown' : says.includes('count') ? 'count' : 'nothing';
}

/** Several things in one text: `red, blue` or `a@x.co; b@x.co`. An address and a name can have a comma as well. */
const severalIn = (words: string, value: string): boolean => {
  if ((value.match(/[^\s@,;]+@[^\s@,;]+/g) ?? []).length > 1 || (value.match(/\+?\d[\d ()-]{6,}\d/g) ?? []).length > 1) return true;
  return !/(?:address|line1|line2|street|city|state|region|country|name|company|organi[sz]ation|origin|destination|agent|location|store|venue|hotel|url|uri|link|image|photo|avatar|logo|signature|token|key)$/.test(words) && /[^\s,;|][,;|]\s*[^\s,;|]/.test(value) && !/^\s*[-+\d., ()]+\s*$/.test(value);
};

/** An interval as programs write it: `P1M`, `0 0 1 * *`, `@monthly`. */
const INTERVAL = /^\s*(?:R\d*\/)?P(?:\d+[YMWD])*(?:T(?:\d+[HMS])+)?\s*$|^\s*(?:[\d*/,-]+\s+){4,5}[\d*/,-]+\s*$|^\s*@\w+\s*$|^\s*\w*RULE:|\bFREQ=/;

/** Days only, one or from one to another: `1-11 Jan`, `2026-01-01/2026-01-11`. */
const DAYS = /^[\d\s\-–/.:,TZ+]*(?:(?:to|until|till|and|jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december|mon|tue|wed|thu|fri|sat|sun|am|pm)[\d\s\-–/.:,TZ+]*)*$/i;
/** A day or a time of day, and nothing else. */
export const isDay = (value: string): boolean => ONE_DAY.test(value) && !/^\s*\d{9,}\s*$/.test(value);

export interface FieldPlace {
  /** The words of its name, joined by `_`. */
  readonly spelled: string;
  /** It is money that comes on top. */
  readonly fee: boolean;
  /** The call says what is paid in all, and not only what one thing costs. */
  readonly paidInAll: boolean;
  /** The sums that the call names. */
  readonly sums: readonly number[];
  /** The names beside it. */
  readonly beside: readonly string[];
}

/** What a field that holds no sum and no count says about the price. */
export function fieldSays(value: unknown, { spelled, fee, paidInAll, sums, beside }: FieldPlace): FieldSays {
  const nothing = (known: boolean): FieldSays => (known ? 'nothing' : 'unknown');
  if (value === null || value === undefined || value === '') return 'nothing';
  if (typeof value === 'object' && Object.keys(value).length === 0) return 'nothing';
  if (value === false) return nothing(!NO_TO.test(spelled));
  if (value === true) return nothing(YES_TO.test(spelled));
  const again = WHEN_OR_AGAIN.test(spelled);
  const last = spelled.split('_').at(-1) ?? '';
  const identity = (IDENTITY.test(last) || IDENTITY.test(spelled)) && !again;
  const day = A_DAY.test(spelled) && !again;
  if (typeof value === 'number') return nothing(value === 0 || identity || day || (value === 1 && !again) || (spelled === 'limit' && beside.some((name) => /^(?:page|offset|cursor)$/.test(name))) || (last === 'length' && beside.some((name) => /(?:width|height)$/.test(name))));
  if (typeof value === 'object') return nothing(Array.isArray(value) || HOLDS.test(spelled) || HOLDS.test(last) || identity || day || /(?:^|_)(?:address|method|payment|card|tax|shipping|delivery|billing|discount|coupon|details|info|data)$/.test(spelled));
  if (typeof value !== 'string') return 'unknown';
  if (NOTHING_SAID.test(plainSum(value))) return nothing(!NO_TO.test(spelled) || !/^\s*(?:no|none|false|off|never|0)\s*$/i.test(value));
  if (INTERVAL.test(value)) return 'unknown';
  const words = plainSum(value).trim();
  if (spelled === '') return wordsSay(value, false, sums);
  if (COIN_FIELD.test(spelled)) return nothing(A_UNIT.test(words) || (last === 'token' && /[\d_-]/.test(value) && value.length >= 5));
  if (SENT_BY.test(spelled)) return nothing(paidInAll || FREE_OF_COST.test(words) || isDay(value));
  if (fee) return nothing(FREE_OF_COST.test(words));
  if (!again && DAYS.test(value) && /\d/.test(value) && !identity && !(day && isDay(value)) && !FREE.test(spelled)) return 'count';
  if (FREE.test(spelled) && !again) return wordsSay(value, NAMES_A_THING.test(spelled), sums);
  if (day && isDay(value)) return 'nothing';
  if (/references?$|ref$/.test(last) && wordsSay(value.replace(/\p{Nd}+/gu, ' '), true, sums) === 'unknown') return 'unknown';
  if (/^(?:from|to)$/.test(spelled) || identity) return severalIn(spelled, value) ? 'count' : nothing(!currencyWord(value) || !/^(?:account|bank|source)$/.test(last));
  if (KIND_OF_THING.test(spelled) && !again && !PLAIN_WORDS.test(words.replace(/_/g, ' '))) return wordsSay(value.replace(/_/g, ' '), true, sums);
  if (MANNER.test(spelled) && !again) return nothing(PLAIN_WORDS.test(words.replace(/_/g, ' ')) || PLAIN_WORDS.test(words) || /^[a-z]{1,8}[-_]\w*\d\w*$/i.test(value));
  return NAMES_A_THING.test(spelled) && !again ? wordsSay(value, true, sums) : 'unknown';
}

const currencyWord = (value: string): boolean => /(?:^|[^A-Za-z])(?:USD|EUR|GBP|KWD|BHD|OMR|SAR|AED|QAR|EGP|BTC|ETH)(?![A-Za-z])/.test(value);

/** `amount1` and `amount2`, or `amount` and `amount_2`: sums that are paid one after the other. */
export function numberedTwin(names: readonly string[]): string | undefined {
  const bare = (name: string): string => toolWords(name).join('_').replace(/_?\d+$/, '');
  return names.find((name, at) => /\d$/.test(name) && names.some((other, i) => i !== at && bare(other) === bare(name)));
}
