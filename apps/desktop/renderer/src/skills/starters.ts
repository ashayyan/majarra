/**
 * Skills pop-up, Install tab: a small starter set, written for Majarra and bundled as data. Each one
 * is saved as the person's own shared skill, in the language the app is in, only when they press
 * Add. Steps never send, pay or post on their own: anything like that still waits for the person.
 */
import type { Locale } from '../i18n';

export interface StarterSkill {
  /** A spec skill name (small English letters, numbers and dashes), the same in both languages. */
  readonly name: string;
  readonly description: Readonly<Record<Locale, string>>;
  readonly steps: Readonly<Record<Locale, string>>;
}

const lines = (...l: string[]): string => l.map((s, i) => `${i + 1}. ${s}`).join('\n');

export const STARTER_SKILLS: readonly StarterSkill[] = Object.freeze([
  {
    name: 'meeting-notes',
    description: {
      ar: 'حوّل ملاحظات اجتماع إلى ملخص وقرارات ومهام',
      en: 'Turn meeting notes into a summary, decisions and actions',
    },
    steps: {
      ar: lines(
        'اقرأ الملاحظات كاملة قبل الكتابة.',
        'اكتب ملخصًا في ثلاثة أسطر على الأكثر.',
        'اذكر القرارات التي اتُّخذت، كل قرار في سطر.',
        'اذكر المهام: المهمة، ومن يقوم بها، والموعد إن ذُكر.',
        'اسأل عمّا لم يتضح بدل أن تخمّن.',
      ),
      en: lines(
        'Read all the notes before writing.',
        'Write a summary of three lines at most.',
        'List the decisions made, one per line.',
        'List the actions: what, who, and the due date if one was given.',
        'Ask about anything unclear instead of guessing.',
      ),
    },
  },
  {
    name: 'email-reply-draft',
    description: {
      ar: 'اكتب مسودة رد على رسالة بريد بأسلوبي، دون إرسالها',
      en: 'Draft a reply to an email in my voice, without sending it',
    },
    steps: {
      ar: lines(
        'اقرأ الرسالة وحدّد ما يطلبه المرسل.',
        'اكتب ردًا قصيرًا ومهذبًا يجيب عن كل طلب.',
        'استعمل نبرتي المعتادة كما تعرفها من رسائلي السابقة.',
        'ضع بين قوسين ما تحتاج مني أن أؤكده، مثل موعد أو رقم.',
        'اعرض المسودة عليّ ولا ترسلها.',
      ),
      en: lines(
        'Read the email and note what the sender asks for.',
        'Write a short, polite reply that answers each ask.',
        'Use my usual tone, as you know it from my earlier messages.',
        'Put anything I need to confirm, like a date or a number, in brackets.',
        'Show me the draft. Do not send it.',
      ),
    },
  },
  {
    name: 'weekly-summary',
    description: {
      ar: 'لخّص أسبوعي: ما أُنجز، وما بقي، وما يحتاج قرارًا',
      en: 'Summarize my week: what got done, what is left, what needs a decision',
    },
    steps: {
      ar: lines(
        'اجمع ما أنجزناه هذا الأسبوع من المحادثات والمهام.',
        'اكتب ثلاث قوائم: أُنجز، بقي، يحتاج قرارًا مني.',
        'اجعل كل بند في سطر واحد.',
        'اختم بأهم ثلاثة أمور للأسبوع القادم.',
      ),
      en: lines(
        "Gather this week's work from our chats and tasks.",
        'Write three lists: done, left, needs my decision.',
        'Keep each item to one line.',
        'End with the three most important things for next week.',
      ),
    },
  },
  {
    name: 'research-brief',
    description: {
      ar: 'ابحث في موضوع واكتب موجزًا قصيرًا مع المصادر',
      en: 'Research a topic and write a short brief with sources',
    },
    steps: {
      ar: lines(
        'اسألني عن الهدف من البحث إن لم يكن واضحًا.',
        'ابحث في ثلاثة مصادر موثوقة على الأقل.',
        'اكتب الخلاصة في خمس نقاط.',
        'اذكر ما تختلف فيه المصادر وما لم تتأكد منه.',
        'ضع روابط المصادر في آخر الموجز.',
      ),
      en: lines(
        'Ask me what the research is for if it is not clear.',
        'Look at three reliable sources at least.',
        'Write the findings in five points.',
        'Say where sources disagree and what you could not confirm.',
        'List the sources at the end.',
      ),
    },
  },
  {
    name: 'trip-plan',
    description: {
      ar: 'خطّط لرحلة يومًا بيوم حسب ميزانيتي ووقتي',
      en: 'Plan a trip day by day for my budget and time',
    },
    steps: {
      ar: lines(
        'اسألني عن الوجهة والتواريخ والميزانية وعدد المسافرين.',
        'اقترح خطة لكل يوم: صباحًا وظهرًا ومساءً.',
        'اذكر تكلفة تقريبية لكل يوم ومجموعها.',
        'اقترح بديلًا ليوم ممطر أو مزدحم.',
        'لا تحجز ولا تدفع شيئًا. اعرض الخيارات عليّ فقط.',
      ),
      en: lines(
        'Ask me for the place, dates, budget and number of travellers.',
        'Suggest a plan for each day: morning, afternoon and evening.',
        'Give a rough cost for each day and the total.',
        'Suggest a backup for a rainy or crowded day.',
        'Do not book or pay for anything. Only show me the options.',
      ),
    },
  },
  {
    name: 'proofread',
    description: {
      ar: 'دقّق نصًا بالعربية أو الإنجليزية وبيّن التعديلات',
      en: 'Proofread Arabic or English text and show the changes',
    },
    steps: {
      ar: lines(
        'صحّح الإملاء والنحو وعلامات الترقيم.',
        'لا تغيّر المعنى ولا الأسلوب إلا إن طلبت ذلك.',
        'اعرض النص المصحح كاملًا.',
        'ثم اذكر أهم التعديلات في قائمة قصيرة مع السبب.',
      ),
      en: lines(
        'Fix spelling, grammar and punctuation.',
        'Do not change the meaning or the style unless I ask.',
        'Show the whole corrected text.',
        'Then list the main changes briefly, with the reason for each.',
      ),
    },
  },
  {
    name: 'compare-options',
    description: {
      ar: 'قارن بين خيارات في جدول ثم أوصِ بواحد',
      en: 'Compare options in a table, then recommend one',
    },
    steps: {
      ar: lines(
        'اسألني عن الخيارات وما يهمني فيها إن لم أذكره.',
        'اصنع جدولًا: الخيارات في الصفوف، والمعايير في الأعمدة.',
        'اذكر مصدر كل رقم أو قل إنه تقدير.',
        'أوصِ بخيار واحد واشرح السبب في سطرين.',
      ),
      en: lines(
        "Ask me for the options and what matters to me if I didn't say.",
        'Make a table: options in rows, what matters in columns.',
        'Say where each figure comes from, or that it is an estimate.',
        'Recommend one option and give the reason in two lines.',
      ),
    },
  },
  {
    name: 'explain-simply',
    description: {
      ar: 'اشرح موضوعًا صعبًا بكلمات بسيطة ومثال',
      en: 'Explain a hard topic in plain words with an example',
    },
    steps: {
      ar: lines(
        'ابدأ بجملة واحدة تلخص الفكرة.',
        'اشرحها بكلمات بسيطة دون مصطلحات، أو عرّف كل مصطلح.',
        'أعطِ مثالًا من الحياة اليومية.',
        'اختم بسؤال قصير أتأكد به أنني فهمت.',
      ),
      en: lines(
        'Start with one sentence that sums up the idea.',
        'Explain it in plain words, or define each term you use.',
        'Give an example from everyday life.',
        'End with one short question I can use to check I understood.',
      ),
    },
  },
]);
