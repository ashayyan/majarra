import { outline, plainSum, type Outline, type Price } from './said-sum.js';

/**
 * What one line of a checkout page says about money. A line that says nothing about it is left alone.
 * One that does has to be known as a whole: a row of a summary, a row of a thing that is bought, or one
 * of the sentences that shops write and that ask for nothing more. Any other line is not known, and a
 * page with such a line keeps its pay button closed.
 *
 * TOPICS only tell which lines are about money, and what is said to the person when one is not known.
 */

export type Topic = 'again' | 'part' | 'added' | 'each' | 'words';

export interface LineSays {
  /** Null: every word of it is known. */
  readonly unknown: Topic | null;
  /** Sums that are asked for, or may be. */
  readonly asked: readonly Price[];
  /** The price of what is bought, before what is taken off and before what comes on top. */
  readonly goods: readonly Price[];
  /** The same without its tax: `Total before VAT`. */
  readonly bare: readonly Price[];
  /** Tax, shipping and the like, with the rate that is named beside them. */
  readonly fees: readonly { readonly price: Price; readonly rate: number | null; readonly tax: boolean }[];
  /** Taken off. */
  readonly less: readonly Price[];
  /** Sums that are said to be in the total, or paid in its place. */
  readonly inside: readonly { readonly price: Price; readonly times: number }[];
  /** The price of one: `SAR 300 per night`, `SAR 400 x 2 nights`. */
  readonly each: readonly { readonly price: Price; readonly unit: string; readonly times: number | null }[];
  /** How many there are: `2 adults`, `Rooms: 3`. */
  readonly counts: readonly (readonly [unit: string, count: number])[];
  /** Days and hours that are named. */
  readonly dates: readonly string[];
}

const arabicPlain = (source: string): string => source.replace(/[\u0600-\u06ff]+/g, (word) => plainSum(word));
const L = String.raw`(?<![\p{L}\p{N}])`;
const R = String.raw`(?![\p{L}\p{N}])`;
const words = (source: string): RegExp => new RegExp(`${L}(?:${arabicPlain(source)})${R}`, 'u');
/** Arabic words with what is written on to them. */
const ar = (list: string): string => `[وبلف]?(?:ال|لل)?(?:${list})`;

const TAXES = 'tax|taxes|vat|gst|sales tax|value added tax|(?:import |customs )?dut(?:y|ies)|customs';
const FEE_WORDS = `${TAXES}|fees?|shipping|delivery|postage|freight|courier|carrier|handling|surcharges?|gratuity|tips?|insurance|service charge`;
const FEE_WORDS_AR = 'ضريبة|ضرائب|القيمة المضافة|شحن|توصيل|رسوم|جمارك|جمركية|تأمين|إكرامية|بقشيش|مندوب|شركة الشحن';

const TOPICS: readonly (readonly [Topic, RegExp])[] = [
  [
    'again',
    words(
      String.raw`every|repeat\w*|recur\w*|renew\w*|auto\w*|subscri\w*|member\w*|contract\w*|mandate|standing|rolling|again|until|continues|continuous\w*|weeks?|weekly|biweekly|bimonthly|fortnight\w*|months?|monthly|quarter\w*|years?|yearly|annual\w*|annum|daily|trial|commit\w*|ongoing|indefinite\w*|cancel\w*|revoked?|term|mo|mth|yrs?|wk|(?:# )+(?:days?|hours?)|${ar('شهر|شهرا|شهور|أشهر|شهرين|شهري|شهريا|شهرية|سنة|سنوات|سنتين|سنوي|سنويا|سنوية|عام|عاما|أعوام|أسبوع|أسابيع|أسبوعين|أسبوعي|أسبوعيا|يومي|يوميا|كل|تجديد|يتجدد|تتجدد|يجدد|تلقائيا|تلقائي|آليا|اشتراك|اشتراكك|عضوية|عضويتك|عقد|التزام|يتكرر|تتكرر|يكرر|تكرار|مستمر|مستمرة|يستمر|حتى الإلغاء|إلغاء|مرة أخرى|مجددا')}|(?:# )+${ar('يوم|يوما|أيام')}`,
    ),
  ],
  [
    'part',
    words(
      String.raw`half|halves|thirds?|partial\w*|partly|deposit\w*|down ?payment|rest|remainder|remain\w*|instal\w*|later|upfront|advance|split|outstanding|ow(?:e|ed|es|ing)|hold|held|reservation (?:fee|only)|pre ?paid|pre ?payment|(?:first|second|third|next|final|last|one) (?:payment|charge)|# (?:of|من) #|payments|${ar('نصف|ثلث|ربع|باقي|متبقي|المتبقية|لاحقا|عربون|مقدم|دفعة|دفعات|قسط|أقساط|تقسيط|جزء|تأجيل')}|عند (?:الوصول|الاستلام|التسليم|الشحن)`,
    ),
  ],
  ['added', words(String.raw`${FEE_WORDS}|extras?|additional\w*|added|adds?|plus|net|gross|exclu\w*|excl|ex|incl\w*|without|higher|more|commission|interest|donations?|shipped|ships?|${ar(`${FEE_WORDS_AR}|زائد|إضافي|إضافية|يضاف|تضاف|سيضاف|ستضاف|شامل|شاملة|يشمل|تشمل|مشمول|مشمولة|عمولة|فوائد`)}`)],
  ['added', /(?:^| )\+(?: |$)/u],
  ['each', words(`each|per|nightly|pp|pax|(?:from|about|approx|around|starting at) §|${ar('للشخص|لكل|لليلة|للقطعة|للتذكرة|للوحدة|الواحد|الواحدة|ابتداء')}`)],
  ['each', /§ (?:\/|x|an? (?!\p{L}* ?§))|x §|[~≈]/u],
  [
    'words',
    words(
      String.raw`pay|pays|paying|paid|unpaid|payable|payment|charg\w*|bill\w*|debit\w*|deduct\w*|withdr\w*|taken|collect\w*|due|cost\w*|pric\w*|sum|amounts?|totals?|spen[dt]|balance|authori[sz]\w*|cash|fund\w*|credited|hundred|thousand|million|money|invoice\w*|discounts?|coupons?|vouchers?|save|saved|savings?|off|refund\w*|points|worth|bank|¤|${ar('ادفع|دفع|تدفع|يدفع|ستدفع|سيدفع|مدفوع|خصم|يخصم|سيخصم|يسحب|سيسحب|سحب|سعر|أسعار|مبلغ|إجمالي|مجموع|ثمن|تكلفة|قيمة|مستحق|مستحقة|مطلوب|رصيد|رصيدك|بطاقتك|حسابك|ألف|ألفي|ألفين|آلاف|مئة|مائة|مليون|فاتورة|فاتورتك|قسيمة|توفير|وفرت|تحصل|تحصيل')}`,
    ),
  ],
  ['words', /#%/u],
];

const topicOf = (said: string): Topic | null => TOPICS.find(([, about]) => about.test(said))?.[0] ?? null;

// ---------------------------------------------------------------- what is taken for one word

const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|يناير|فبراير|مارس|أبريل|ابريل|مايو|يونيو|يوليو|أغسطس|سبتمبر|أكتوبر|نوفمبر|ديسمبر)';
const LENDER = '(?:tabby|tamara|klarna|afterpay|clearpay|affirm|spotii|postpay|cashew|تابي|تمارا)';
const DOCUMENT = '(?:(?:driving|driver s|drivers|vehicle|car|trade|business|professional) (?:licen[cs]e|registration)|passport|iqama|national id|id card|residen(?:ce|cy)(?: permit)?|visa|work permit)';
const DOCUMENT_AR = '(?:رخصة (?:القيادة|السير|قيادة|سير|مركبة|المركبة|العمل|البلدية)|(?:ال)?إقامة|جواز(?: السفر)?|الهوية(?: الوطنية)?|هوية مقيم|السجل التجاري|استمارة المركبة)';
/** Names and turns of speech with a word of money or time in them that say nothing about what is paid. */
const NAMES: readonly (readonly [RegExp, string])[] = (
  [
    // Goods, papers and numbers.
    [String.raw`(?:daily|weekly|monthly|yearly|annual) (?:planner|calendar|diary|journal|agenda|notebook|organi[sz]er)s?`, 'thing'],
    [String.raw`(?:renewal of|renew) (?:your |my |a |an |the )?${DOCUMENT}|${DOCUMENT} renewal`, 'thing'],
    [`(?:تجديد|خدمة تجديد) ${DOCUMENT_AR}`, 'thing'],
    [String.raw`#% (?:cotton|wool|linen|silk|polyester|leather|natural|organic|arabica|cocoa|recycled|pure|قطن|صوف|طبيعي)`, 'thing'],
    [String.raw`tax invoice|فاتورة ضريبية|(?:vat|tax) (?:registration )?(?:number|no|id)(?: #)?|الرقم الضريبي(?: #)?`, 'thing'],
    [String.raw`(?:# )+(?:years?|months?) (?:limited )?warranty|warranty (?:# )+(?:years?|months?)|ضمان (?:# )?(?:سنة|سنتين|سنوات)`, 'thing'],
    [String.raw`(?:learn|read|show|see|view|find out) more|first name|last name`, 'thing'],
    [String.raw`expires?(?: on)? # \/ #|valid (?:thru|until) # \/ #`, 'card'],
    [String.raw`(?:sun|mon|tues?|wed(?:nes)?|thur?s?|fri|satur?)(?:day)?|الأحد|الاثنين|الثلاثاء|الأربعاء|الخميس|الجمعة|السبت`, 'DAY'],
  ] as const
).map(([source, name]) => [new RegExp(`${L}(?:${arabicPlain(source)})${R}`, 'gu'), name]);
/** Taken for one word each: a time of the day, a date, and how long something takes. */
const CLOCK = /(?<![\d:])\d{1,2}:\d{2}(?::\d{2})?(?: ?[ap]m\b)?|\b\d{1,2} ?[ap]m\b/gu;
const DATE = new RegExp(
  arabicPlain(String.raw`(?<![\d.,])\d{1,2}(?:st|nd|rd|th)? (?:of )?${MONTH}(?!\p{L})(?:,? \d{4}(?!\d))?|(?<!\p{L})${MONTH} \d{1,2}(?:st|nd|rd|th)?(?![\d.,:]\d|\d)(?:,? \d{4}(?!\d))?|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b`),
  'gu',
);
const TIME = new RegExp(
  `${L}(?:${arabicPlain(String.raw`(?:# ?(?:to|or|and|إلى|أو|و)? ?)?(?:#|one|two|three|four|five|a few) (?:(?:business|working|calendar) )?(?:minutes?|mins?|hours?|hrs?|days?|weeks?|يوم|يوما|أيام|ساعة|ساعات|أيام عمل|دقيقة|دقائق)(?: (?:business|working) days)?|يومين|يوم(?: عمل)? واحد`)})${R}`,
  'gu',
);

// ---------------------------------------------------------------- lines that are known

const set = (list: string): ReadonlySet<string> => new Set([...plainSum(list).split(/\s+/).filter((word) => word !== ''), 'DAY', 'DATE', 'CLOCK', 'TIME', '¤']);
const COMMON = 'a an the your my our this these that it is are be can you we i in on at by to of for and or with via using here all see view show hide edit change select choose enter use new read about help support contact us need question questions info information detail details summary overview page home back close menu option options method methods type status step now please thing faq faqs policy policies terms conditions privacy service';
/** Words about how it is paid. Any of them in any order ask for nothing more. */
const PAYING = set(
  `${COMMON} pay payment payments paying card cards credit debit visa mastercard mada amex american express apple google samsung stc paypal unionpay discover maestro jcb sadad knet tabby tamara klarna afterpay billing address addresses checkout secure securely secured security safe safely encrypted encryption ssl protect protected protection provider providers accepted accept transaction transactions number name holder cardholder expiry expiration date cvv cvc csc code zip postal same different default invoice invoices receipt emailed email e mail bank order orders bag cart basket purchase purchases buy online fast easy simple currency language country region city discount discounts coupon coupons promo voucher vouchers gift apply have redeem remember save saved refund refunds wallet
  الدفع دفع ادفع طريقه طرق وسيله وسائل بطاقه البطاقه بالبطاقه ببطاقه بطاقتك ائتمان الائتمان ائتمانيه مدي فيزا ماستركارد ابل باي جوجل باي بال امن امنه الامن بامان مشفر مشفره محمي معلومات بيانات تفاصيل عنوان الفاتوره فاتوره الفواتير الكترونيا الكتروني رقم اسم حامل تاريخ الانتهاء رمز الامان حفظ اختر ادخل تعديل تغيير كود كوبون الخصم خصم قسيمه تطبيق لديك هل او و مع عبر من الي في علي طلبك الطلب الان تابي تمارا المحفظه بنكي بنك تحويل`,
);
/** Words about how and when it comes. */
const COMING = set(
  `${COMMON} shipping delivery ship ships shipped shipment shipments deliver delivers delivered delivering dispatch dispatched arrive arrives arriving pickup pick up collection store stores standard economy express normal fast same next from within between before today tomorrow tonight morning evening afternoon get receive estimated expected date time slot window free tracked track tracking address addresses door order orders placed return returns returned exchange exchanges easy refunds refund carefully packed packaging weekend
  الشحن شحن التوصيل توصيل يصل تصل يصلك يشحن خلال في الي من علي عنوان العنوان مجاني مجانا مجانيه سريع السريع عادي العادي اليوم غدا قبل بعد بين متوقع المتوقع موعد الموعد وقت الوقت طلبك الطلب سياسه الاسترجاع الاستبدال الارجاع تتبع الاستلام استلام المنزل تفاصيل معلومات طريقه طرق خيارات اختر تعديل تغيير`,
);
/** Letters to subscribers, and the menu of a shop. */
const NEWS = set(`${COMMON} subscribe subscription subscriptions weekly monthly newsletter newsletters best offers offer deals deal news latest sign up get receive email emails e mail mails inbox no spam unsubscribe anytime save gift cards card sale join النشره البريديه اشترك في احدث العروض عروض اسبوعيه شهريه`);
/** Words of which one has to stand in a line of letters or of a menu, so that it is one. */
const IS_NEWS = words('newsletters?|spam|deals|gift cards|النشرة|العروض');
const allOf = (list: ReadonlySet<string>, said: string): boolean => said.split(' ').every((word) => list.has(word) || list.has(word.replace(/^و/, '')));

const FEES = `(?:(?:all|any|applicable|sales|local|import|#%) )*(?:${FEE_WORDS}|charges)(?: (?:and|or|x) (?:(?:all|any|other|applicable) )*(?:${FEE_WORDS}|charges))*`;
const FEES_AR = `(?:(?:جميع|كل|كافة) )?${ar(FEE_WORDS_AR)}(?: (?:ال)?(?:قيمة المضافة|توصيل|شحن|خدمة))?(?: #%)?(?: (?:و )?${ar(FEE_WORDS_AR)})*`;
const known = (source: string): RegExp => new RegExp(`^(?:${arabicPlain(source.replaceAll('FEES', FEES).replaceAll('ARFEE', FEES_AR))})$`, 'u');
const AGO = '(?:my |your |available |current )?';

/** Sentences without a sum, or whose sums are not what is paid: free from a sum on, what it cost before, what the person has. */
const SAID = [
  // Nothing on top, and nothing later.
  String.raw`(?:there (?:is|are) )?(?:no|zero|without)(?: (?:extra|additional|hidden|booking|service|delivery|shipping|credit card|card|and|or))* (?:fees?|charges?|costs?|interest|deposit|prepayment|subscription|commitment|interest or fees)(?: (?:needed|required|apply|to pay|added))?`,
  String.raw`(?:this is )?(?:a )?(?:one time|once only|single)(?: only)? (?:payment|purchase|gift|charge|donation|fee)`,
  String.raw`(?:it|this|this plan|this order) (?:does not|doesn t|will not|won t) (?:auto )?renew(?: automatically)?|auto ?(?:-|matic )?renew(?:al)?(?: is)? (?:off|disabled|turned off)|no (?:auto ?|automatic )?renewals?`,
  String.raw`(?:free|full) (?:cancellation|refund)(?: (?:until|before|within|up to)(?: DAY| DATE| CLOCK| TIME| before| on)*(?: arrival| check in)?)?|non refundable|fully refundable|refundable`,
  String.raw`(?:all )?(?:prices? |the price |total |taxes )?(?:include|includes|including|incl|inclusive of) FEES|FEES (?:(?:is|are) )?(?:included|incl)(?: in (?:the )?(?:prices?|total))?|FEES free|free FEES(?: and FEES)?`,
  String.raw`(?:(?:جميع )?(?:السعر|الأسعار|الإجمالي|المجموع|المبلغ) )?(?:يشمل|تشمل|شامل|شاملة|شاملا|شامل ل) ARFEE|ARFEE (?:مشمولة|مشمول)(?: في السعر)?|بدون (?:أي )?(?:رسوم|فوائد|تكاليف)(?: (?:إضافية|خفية))?|(?:دفعة|تبرع|تبرع) (?:لمرة )?واحدة|(?:تبرع |دفع )?لمرة واحدة`,
  // Ways to pay and to get it that are offered.
  String.raw`(?:pay )?(?:cash|card|pay|payment)(?: by card| in cash)? (?:on|upon) (?:delivery|collection|pick ?up)(?: cod)?(?: available)?|cod|(?:الدفع|نقدا|الدفع نقدا) عند (?:الاستلام|التسليم)(?: متاح)?`,
  String.raw`(?:buy now )?pay (?:later|monthly|in instal?lments)(?: (?:with|by|using) ${LENDER})?`,
  String.raw`orders? (?:placed )?before CLOCK (?:are|is) (?:sent|shipped|dispatched) (?:every day|the same day|same day|today)`,
  String.raw`return (?:shipping|postage) is paid by the buyer|(?:return it|returns?|easy returns?|refunds?) (?:in|within|for) TIME|TIME (?:free |easy )?(?:returns?|money back(?: guarantee)?|refunds?)|(?:if you are not happy )?return it in TIME`,
  String.raw`by (?:placing|clicking|tapping|pressing|completing|continuing|confirming|making)[^§#%+]{0,60}you (?:agree|accept|consent)(?: to| with)?(?: (?:the|our|these|its|shop|store|and|general|s|all|terms|conditions|of|use|sale|service|purchase|privacy|policy|policies|notice|agreement|returns?|refunds?|cancellation|payment|delivery|shipping))*`,
  String.raw`add (?:a |an )?(?:tip|note|gift|gift note|gift message|gift wrap|message|coupon|promo code|discount code|card|new card|address|new address|payment method|item|items|more items|product|products)|gift (?:cards?|vouchers?|wrap(?:ping)?)`,
  // Labels with nothing beside them.
  String.raw`(?:your )?prices?(?: (?:details|summary|breakdown|overview))?|(?:all )?prices (?:(?:are|shown|listed|is) )*in ¤|currency ¤|(?:جميع )?الأسعار (?:ب|بال|في )?¤|العملة ¤|تفاصيل (?:السعر|الدفع|الفاتورة|المبلغ)|ملخص (?:الطلب|الدفع|السعر|الفاتورة)`,
  String.raw`(?:[\p{L}]+ )?bill(?: for (?:DATE|${MONTH})(?: #)?)?|bill (?:number|no|date|period|ref|reference)(?: (?:#|DATE))*|invoice(?: (?:number|no|ref|reference|date|inv|[a-z]{1,3}))*(?: (?:#|DATE))*|(?:رقم )?(?:ال)?فاتورة(?: [\p{L}]+)?(?: #)?|(?:رقم الفاتورة|تاريخ الفاتورة)(?: (?:#|DATE))?`,
  String.raw`(?:# )?${ar('سنة|شهر')}|# (?:year|month)`,
  String.raw`(?:step|page|section|shipment|parcel|package|delivery|الخطوة|خطوة|الشحنة|شحنة) # (?:of|من|\/) #`,
  String.raw`total # (?:reviews?|ratings?|points|orders?)|total (?:weight|quantity|items|points)(?: #)?(?: \p{L}+)?`,
  String.raw`(?:sub ?total|shipping|delivery|postage|handling|tax|taxes|vat|gst|fees|service fees?|discounts?|coupon|promo code|total|insurance|tip|المجموع الفرعي|الشحن|التوصيل|الضريبة|الرسوم|الخصم|رسوم (?:الشحن|التوصيل|الخدمة)|الإجمالي|المجموع)`,
  String.raw`(?:estimated )?(?:shipping|delivery|tax|taxes|vat)`,
  String.raw`-? ?#%(?: off)?|save(?: up to)? #%|(?:you |will |you will )?earn # points|(?:earn|collect) points`,
].map(known);

/** The same with a sum of any size in them. */
const FREE_OF_IT = [
  String.raw`free (?:standard |express |home )?(?:shipping|delivery|returns?)(?: (?:on|for|with))?(?: all)?(?: orders?| purchases?)? (?:over|above|from|of) §(?: or more)?|(?:spend|add) § more (?:to (?:get|qualify for|unlock)|for) free (?:shipping|delivery)`,
  String.raw`(?:shipping|delivery) (?:is )?free (?:over|above|from|on orders (?:over|above)) §|(?:minimum|maximum|min|max) (?:order|purchase|spend)(?: (?:value|amount))?(?: (?:is|of))? §`,
  String.raw`${AGO}(?:wallet|gift card|store credit|points) balance(?: is)? §|(?:available|رصيد المحفظة|رصيدك|رصيد محفظتك|رصيدك (?:الحالي|المتاح)|الرصيد المتاح)(?: balance)? §`,
  String.raw`(?:the )?(?:original|regular|list|old|usual|previous|former|retail|market)(?: price)? §|(?:was|rrp|msrp|compare at) §|(?:السعر (?:الأصلي|السابق|القديم|قبل الخصم)|كان|بدلا من) §`,
  String.raw`(?:you (?:will )?)?(?:earn|collect|get) # (?:\p{L}+ )?points worth §(?: with this (?:order|purchase))?|total savings? §|you (?:save|saved)(?: up to)? §(?: #%)?|وفرت §|إجمالي (?:الخصم|التوفير|الخصومات) §`,
  String.raw`${ar('شحن|توصيل')} (?:مجاني|مجانا)(?: (?:على|ل))?(?: ${ar('طلبات|مشتريات')})? (?:فوق|من|أكثر من|بقيمة|عند الشراء ب) §(?: (?:أو أكثر|فأكثر))?|(?:أضف|اشتر ب) § (?:للحصول على|لتحصل على) (?:شحن|توصيل) مجاني|الحد (?:الأدنى|الأقصى) للطلب §`,
].map(known);

/** Sums that are in what is paid. The first group is a price that is asked now, whatever stands before it. */
const INSIDE = [
  String.raw`(?:of which|thereof|includes?|including|incl|contains)(?: (?:FEES|#%))? §(?: (?:in|of|for))?(?: FEES)?(?: #%)?|(?:منها|شامل|شاملة|يشمل|متضمنة) (?:ARFEE )?§(?: ARFEE)?`,
  String.raw`(?:in property currency|estimated (?:order )?total|now|now only|today only|الآن|السعر الآن) §`,
  String.raw`§ (?:includes?|including|incl)(?: FEES)?(?: §)?(?: (?:in )?FEES)?`,
].map(known);
/** Paid in parts that make up the total: they are held against it, times how many there are. */
const IN_PARTS = [
  String.raw`(?:(?:or|with|${LENDER}|pay in|pay|split (?:it )?(?:in|into)|split (?:your )?(?:bill|purchase|order) (?:in|into)|in|with ${LENDER}) )*# (?:(?:interest free|equal|easy|monthly|free) )*(?:payments|instal?lments) of §(?: (?:with|by|from|at)(?: ${LENDER})| ${LENDER}| (?:no|without) (?:fees|interest)| interest free)*`,
  String.raw`(?:(?:أو|مع|${LENDER}|قسمها|قسم (?:فاتورتك|مشترياتك|طلبك)|ادفع|ادفعها|على) )*# (?:دفعات|أقساط)(?: (?:متساوية|شهرية))? (?:بقيمة|بمبلغ|كل منها) §(?: (?:مع|من|عبر|بدون فوائد|بدون رسوم|بلا فوائد)(?: ${LENDER})?| ${LENDER})*`,
].map(known);
/** Offers of something else, that nobody took. */
const OFFERS = [String.raw`(?:every|each) (?:gift|donation) of § (?:feeds|gives|buys|provides|helps|supports|plants|educates) [^§#%+/]{1,60}`, String.raw`protect (?:your|this) (?:purchase|order|item)s? for §`].map(known);

/** Labels of the rows of a summary. */
const FEE_ROW = new RegExp(`^(?=.*(?:${L}(?:${FEE_WORDS}|charges)${R}|${arabicPlain(FEE_WORDS_AR)}))(?:(?:${FEE_WORDS}|charges|and|x|estimated|standard|express|economy|flat|rate|fixed|local|city|service|booking|small|order|bag|cleaning|total|platform|processing|packaging|gift|wrap|international|home|added|value|free|this|the|of|for|#%|${arabicPlain(`${ar(FEE_WORDS_AR)}|${ar('خدمة|تقديرية|تقديري|سريع|دفع|طلب|حجز|تغليف|قيمة|مضافة')}|و|#%`)})(?: |$))+$`, 'u');
const TAX_ROW = new RegExp(`${L}(?:${TAXES})${R}|${arabicPlain('ضريبة|ضرائب')}`, 'u');
const GOODS_ROW = known(
  String.raw`(?:cart |order |basket |your |items? )*sub ?-?total(?: \(?# (?:items?|products?))?(?: #)?|(?:items?|item s|products?|merchandise|goods)(?: total| subtotal| #| cost| costs| price)*|total (?:items?|item costs?|products?|goods|merchandise|price|cost)?(?: #)?|(?:base |total )?fare|prices?|room(?: rate| price| #)*|basket|bag|unit price|# (?:items?|products?|tickets?|rooms?|nights?)|(?:المجموع الفرعي|مجموع (?:المنتجات|السلع|السلة|الأصناف)|إجمالي (?:المنتجات|السلع|الأصناف)|المنتجات|السعر|سعر (?:المنتج|المنتجات)|القيمة)(?: #)?(?: ${ar('منتجات|منتج|قطع|قطعة|أصناف')})?`,
);
const BARE_ROW = known('total(?: price| amount)? (?:before|excl|excluding|without|ex) FEES|(?:الإجمالي|المجموع) (?:قبل|غير شامل|بدون) ARFEE');
/** A total that has not got everything in it, so it is no price of the goods alone. */
export const LESS_ROW = known(
  String.raw`(?:(?:order|your|total|promo|promotional|promotion|coupon|voucher|member|cart|first|special|extra) )*(?:discounts?|coupon|promo|promo code|promotion|voucher|savings?|rebate|offer|gift card|you saved?|you save|off)(?: (?!price|total|after)[\p{L}\d]+| #%| #| applied)*|(?:ال)?(?:خصم|خصومات|كوبون|قسيمة|توفير)(?: (?!بعد)[\p{L}\d]+| #%)?`,
);
const PAID_ROW = known('(?:amount|already|total)? ?paid(?: so far)?|المبلغ المدفوع');
/** Rows of a bill for a month that is over are paid once, whatever the plan is called. */
const PLAN_ROW = known('(?:monthly|weekly|yearly|annual) (?:plan|package|rent|charge|charges|usage|service|line rental|bill|fee|fees)|الباقة الشهرية|الاشتراك الشهري');

const UNITS: readonly (readonly [string, string])[] = [
  ['night', 'nights?|ليلة|ليال|ليالي|ليلتين|لليلة'],
  ['person', 'persons?|people|guests?|adults?|child|children|passengers?|travell?ers?|pax|heads?|pp|participants?|attendees?|شخص|أشخاص|للشخص|ضيف|ضيوف|بالغ|بالغين|مسافر|مسافرين'],
  ['room', 'rooms?|غرفة|غرف'],
  ['ticket', 'tickets?|seats?|تذكرة|تذاكر|للتذكرة|مقعد|مقاعد'],
  ['item', 'items?|pieces?|pcs|units?|copies|copy|articles?|products?|ea|each|quantity|qty|قطعة|قطع|للقطعة|منتج|منتجات|الكمية|عدد|العدد|الواحد|الواحدة|للوحدة'],
  ['day', 'days?|يوم|أيام|باليوم'],
  ['hour', 'hours?|hrs?|ساعة|ساعات|بالساعة'],
  ['weight', 'kgs?|kilos?|kilograms?|grams?|g|lbs?|pounds?|كجم|كيلو'],
  ['size', 'm|m2|sqm|metres?|meters?|square metres?|square meters?|km|متر|أمتار'],
];
const UNIT_NAMES = UNITS.map(([, names]) => names).join('|');
const unitOf = (name: string): string => UNITS.find(([, names]) => new RegExp(`^(?:${arabicPlain(names)})$`, 'u').test(name))?.[0] ?? name;
/** Names of what can be counted and paid for one by one. */
export const COUNTABLE: ReadonlySet<string> = new Set(UNITS.map(([name]) => name).filter((name) => name !== 'size'));
const COUNTED = new RegExp(`${L}# (?:x )?(?:\\p{L}+ )??(${arabicPlain(UNIT_NAMES)})${R}|${L}(${arabicPlain(UNIT_NAMES)}) (?:x )?#(?!%)`, 'gu');
const PER = new RegExp(`§ (?:(?:for )?(?:per|each|a|an|/|لكل)|/) ?(${arabicPlain(UNIT_NAMES)}|\\p{L}+)?|§ (${arabicPlain('للشخص|لليلة|للقطعة|للتذكرة|للوحدة|باليوم|بالساعة|للغرفة|each|pp|nightly|ea')})${R}`, 'u');
const TIMES = new RegExp(`^(?:(.*?) )?(?:§ x # ?(${arabicPlain(UNIT_NAMES)})?|# (?:(${arabicPlain(UNIT_NAMES)}) )?x §)( §)?$`, 'u');

const NOTHING: LineSays = { unknown: null, asked: [], goods: [], bare: [], fees: [], less: [], inside: [], each: [], counts: [], dates: [] };

/** Where one sentence ends and the next begins; not after a short form such as `incl.`. */
const SENTENCES = /(?<!\b(?:incl|excl|approx|max|min|no|vs|est|st|dr|ex|inc)\.)(?<=[.!?؟;؛])\s+(?=\S)|\s+[|•·]\s+|\s+[–—]\s+(?=[\p{L}])/u;

interface Clause extends Outline {
  readonly dates: readonly string[];
}

function clauseOf(text: string): Clause | null {
  const dates: string[] = [];
  const kept = (name: string) => (said: string): string => {
    dates.push(said);
    return ` ${name} `;
  };
  const plain = plainSum(text)
    .replace(/(?<=\p{L})[-‑](?=\p{L})/gu, ' ')
    .replace(CLOCK, kept('CLOCK'))
    .replace(DATE, kept('DATE'));
  // Words in capital letters stay as they are: `outline` makes them small again.
  const said = outline(plain);
  if (said === null) return null;
  let left = said.words.replace(/(?<!\p{L})clock(?!\p{L})/gu, 'CLOCK').replace(/(?<!\p{L})date(?!\p{L})/gu, (word, at: number, all: string) => (dates.length > 0 && !/(?:expiry|delivery|due|bill|invoice) $/.test(all.slice(0, at)) ? 'DATE' : word));
  for (const [name, by] of NAMES) left = left.replace(name, by);
  return { ...said, words: left.replace(/\s+/g, ' ').trim(), dates };
}

/** `-SAR 100.00`, `SAR 100.00-`. */
const MINUS = /(?:^|[\s:(])[-−–]\s?(?=\p{Sc}|\p{Nd}|[a-z]{2,3}\.?\s?\p{Nd}|ر\.?س)|(?<=\p{Nd})[-−](?=\s|$)|(?<=\p{Nd}\s(?:sar|ر\.س\.?))[-−]$/iu;

function readClause(text: string, bill: boolean): LineSays {
  const clause = clauseOf(text);
  if (clause === null) return { ...NOTHING, unknown: 'words' };
  const { sums, numbers, dates } = clause;
  const said = clause.words;
  const counts: [string, number][] = [];
  const at = (index: number): number => numbers[(said.slice(0, index).match(/#/g) ?? []).length] ?? NaN;
  for (const found of said.matchAll(COUNTED)) counts.push([unitOf(found[1] ?? found[2] ?? ''), at(found.index + found[0].indexOf('#'))]);
  for (const found of said.matchAll(/(?<!\/ )# (?!(?:reviews?|ratings?|stars?|points|x)(?!\p{L}))(\p{L}+)/gu)) counts.push([unitOf(found[1] ?? ''), at(found.index)]);
  if (/^#$/.test(said)) counts.push(['', numbers[0] ?? NaN]);
  const topic = topicOf(said);
  const timed = said.replace(TIME, 'TIME');
  // When it comes says nothing about how many there are.
  const coming = sums.length === 0 && allOf(COMING, timed);
  const facts = coming ? NOTHING : { ...NOTHING, counts, dates };
  if (sums.length === 0) {
    const payee = /^(?:pay|payment|paying) to ([^#%+]+)$/u.exec(said)?.[1];
    const quiet = topic === null || (payee !== undefined && topicOf(payee) === null) || SAID.some((one) => one.test(said) || one.test(timed)) || allOf(PAYING, said) || coming || (IS_NEWS.test(said) && allOf(NEWS, said)) || (bill && PLAN_ROW.test(said)) || LESS_ROW.test(said) || PAID_ROW.test(said);
    return quiet ? facts : { ...facts, unknown: topic };
  }
  const minus = MINUS.test(plainSum(text));
  const unknown = (why: Topic | null = topic): LineSays => ({ ...facts, asked: sums, unknown: why ?? 'words' });
  if (FREE_OF_IT.some((one) => one.test(said))) return /^(?:you|وفرت)/u.test(said) && !/points/.test(said) ? { ...facts, less: sums } : facts;
  if (OFFERS.some((one) => one.test(said))) return { ...facts, inside: sums.map((price) => ({ price, times: 1 })) };
  // `Was SAR 1,250.00 Now SAR 850.00`: what is asked is the second one.
  if (sums.length === 2 && new RegExp(`^(?:was|before|كان) § (?:now|${plainSum('الآن')}) §$`, 'u').test(said)) return { ...facts, goods: sums.slice(1) };
  if (IN_PARTS.some((one) => one.test(said))) return { ...facts, inside: sums.map((price) => ({ price, times: numbers[0] ?? NaN })) };
  if (INSIDE.some((one) => one.test(said))) return { ...facts, inside: sums.map((price) => ({ price, times: 1 })) };
  const times = TIMES.exec(said);
  if (times !== null && topicOf(times[1] ?? '') === null) {
    const [one, line] = sums;
    const own = { price: one as Price, unit: unitOf(times[2] ?? times[3] ?? 'item'), times: numbers.at(-1) ?? NaN };
    return { ...facts, each: [own], goods: line === undefined ? [] : [line] };
  }
  const per = PER.exec(said);
  if (per !== null) {
    const rest = said.replace(per[0], ' ').replace(COUNTED, ' ').replace(/§/g, ' ').replace(/\s+/g, ' ').trim();
    const unit = unitOf(per[1] ?? per[2] ?? '');
    if (/^(?:week|month|quarter|year|annum|mo|yr|wk|شهر|سنه|عام|اسبوع)s?$/u.test(unit)) return unknown('again');
    if (unit === '' || topicOf(rest) !== null) return unknown('each');
    return { ...facts, each: [{ price: sums[0] as Price, unit, times: null }], goods: sums.slice(1) };
  }
  const row = /^([^§]*?) ?§(?: §)?$/u.exec(said);
  const label = (row?.[1] ?? '').trim();
  if (row !== null) {
    if (minus && (label === '' || LESS_ROW.test(label) || topicOf(label) === null)) return { ...facts, less: sums.slice(0, 1) };
    if (LESS_ROW.test(label)) return { ...facts, less: sums.slice(0, 1) };
    if (PAID_ROW.test(label)) return { ...facts, inside: sums.map((price) => ({ price, times: 1 })) };
    if (BARE_ROW.test(label)) return { ...facts, bare: sums };
    if (GOODS_ROW.test(label) || (bill && PLAN_ROW.test(label))) return { ...facts, goods: sums };
    if (FEE_ROW.test(label)) return { ...facts, fees: sums.slice(0, 1).map((price) => ({ price, rate: label.includes('#%') ? (numbers[0] ?? null) : null, tax: TAX_ROW.test(label) })) };
    // A thing that is bought: `Lamp`, `Domain name 1 year`, `Lamp -32%`.
    const thing = label.replace(/ ?(?:# (?:years?|months?|days?|hours?)|-? ?#%)$/u, '');
    if (topicOf(thing) === null && !/(?:^| )(?:only|just|then|and|or|to|up|from|about|approx|around|at|over|until|by|of|is|are|be|was|for|with|x|من|حوالي|الي)$/u.test(thing)) return { ...facts, goods: sums };
  }
  // The price before its name.
  const name = /^§ ([^§]+)$/u.exec(said)?.[1];
  if (name !== undefined && topicOf(said) === null && name.split(' ').length <= 6) return { ...facts, goods: sums };
  return unknown();
}

/** What a line says, sentence by sentence. `bill`: the page is a bill. */
export function readLine(text: string, bill = false): LineSays {
  const all = text
    .replace(/\s*\n\s*/g, ' ')
    // The number of things between the buttons for less and for more.
    .replace(/^\s*[-−–]\s*(\p{Nd}{1,3})\s*\+\s*$/u, 'Quantity: $1')
    .split(SENTENCES)
    .map((one) => one.trim())
    .filter((one) => one !== '')
    .map((one) => readClause(one, bill));
  return {
    unknown: all.find(({ unknown }) => unknown !== null)?.unknown ?? null,
    asked: all.flatMap(({ asked }) => asked),
    goods: all.flatMap(({ goods }) => goods),
    bare: all.flatMap(({ bare }) => bare),
    fees: all.flatMap(({ fees }) => fees),
    less: all.flatMap(({ less }) => less),
    inside: all.flatMap(({ inside }) => inside),
    each: all.flatMap(({ each }) => each),
    counts: all.flatMap(({ counts }) => counts),
    dates: all.flatMap(({ dates }) => dates),
  };
}

/** A line of a button that is not pressed, or of a choice that is not made: the page script puts one of these before it. */
export const OTHER_BUTTON = '\ue0b0';
export const NOT_CHOSEN = '\ue0b1';
const TELLS = words(`i|we|you|your|my|me|us|will|pay|pays|charged?|charges|billed|debited|totals?|amount|${ar('إجمالي|مجموع|ادفع|تدفع|سيتم|يتم|ستدفع|أوافق|بطاقتك|حسابك')}`);
/** Whether it only offers something. A page can also write a sentence in such a place, and that is read like any other. */
export const isOffer = (line: string): boolean => {
  if (!line.startsWith(OTHER_BUTTON) && !line.startsWith(NOT_CHOSEN)) return false;
  const said = outline(line)?.words ?? '¤';
  return !TELLS.test(said) || (new RegExp(LENDER, 'u').test(said) && !said.includes('§'));
};

/** Whether a line has to be looked at when a button pays: it has a number in it, or a word about money. */
export const aboutMoney = (text: string): boolean => /\p{N}|\p{Sc}/u.test(text) || topicOf(clauseOf(text)?.words ?? '#%') !== null || topicOf(plainSum(text)) !== null;

/** A page that is a bill for something that was used: `Bill for December`. */
export const isBill = (lines: readonly string[]): boolean => lines.some((line) => new RegExp(`^(?:your )?(?:\\p{L}+ )?bill for (?:the month of )?${MONTH}|^${plainSum('فاتورة')} (?:${plainSum('شهر')} )?${arabicPlain(MONTH)}`, 'u').test(plainSum(line).trim()));

/** Headings over things that are only shown. */
const SHOWN = known(String.raw`you (?:may|might) also (?:like|enjoy|need)|recommended(?: for you| products| items)?|(?:customers|people|others) (?:who bought this )?also (?:bought|viewed|like)|similar (?:items|products)|related (?:items|products)|recently viewed(?: items| products)?|frequently bought together|more (?:from this (?:shop|seller|store)|like this)|top picks(?: for you)?|قد يعجبك أيضا|ربما يعجبك أيضا|منتجات (?:مشابهة|ذات صلة|مقترحة|قد تعجبك)|شوهد مؤخرا`);
export const isShown = (line: string): boolean => SHOWN.test(outline(line)?.words ?? '');
