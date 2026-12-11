# Arabic voice and terminology (مجرة)

Status: v1, 2026-12-11 (UX-AR1). Applies to every Arabic string: `apps/desktop/renderer/src/i18n/ar.json`, main's startup strings, seeded data (starter team) and any Arabic in code a person can see.
Source rules: the ux-araby skill (`.claude/skills/ux-araby/SKILL.md` and its `references/`). This page records the product decisions taken with it; when they disagree, this page wins for Majarra.

## 1. Register and voice

- **فصحى مبسطة**: correct, plain, warm Arabic a product would write. Not Gulf dialect, not a government form.
- No dialect words in UI copy: وش، تبي، الحين، لين، اللي، هذي، ما فيه، ما عندك، تقدر، بعدين، شوي، سكّر، خلص، يشتغل، يسوّي، نجيب، عشان، لسّه، ثاني (for "another"). Use ماذا/ما، تريد، الآن، حتى، الذي/التي، هذه، لا … بعد، يمكنك، لاحقًا، قليلًا، أغلق، انتهى/اكتمل، يعمل، يفعل، نحمّل، لـ، ما زال، آخر.
- A bot's **tone** setting (خليجي، فصحى، مختصر) is about how the bot answers. It never changes the app's own copy.
- Suhail's character stays: result first, then only what you need to trust it. Short sentences, no exclamation marks, no emoji, no corporate apology (no نأسف), no filler (بنجاح، بكل سهولة، نحن هنا لمساعدتك).
- The desert night is in the nouns, not in decoration: سماؤك، كوكب، كوكبة، الشمس، سهيل.

## 2. Grammar decisions

| Decision | Rule | Example |
|---|---|---|
| Gender | Masculine singular address throughout (the grammatical default). | أضف، احفظ، انسَها |
| Buttons, links, palette commands | Masculine imperative. | أرسل، احفظ التغييرات، عدّل {name}، افتح الاستهلاك |
| Dialog chrome (exception) | The four standard controls stay nominal. | إلغاء، إغلاق، رجوع، التالي |
| "New X" commands | Noun + adjective. | بوت جديد، غرفة جديدة، محادثة جديدة |
| Headings, field labels, column headers, dialog titles, nav | Noun phrase or masdar. | تعديل {name}، حذف «{name}»؟، الحد اليومي، المحادثات |
| Status badges and states | Present verb or اسم مفعول, short. | يعمل، ينتظرك، اكتمل، متطابق، جاهز |
| What the person did | Direct past addressed to them. | سمحت بهذه الخطوة، رفضت هذه الخطوة |
| **What the system did or is doing** | **Active with نحن. One voice everywhere.** | حفظنا التغييرات، نسخنا الأمر، أضفنا «{name}» كوكبًا جديدًا، نحمّل المحادثات…، أوقفنا البوت هنا |
| What the system could not do | تعذّر + masdar, then the recovery. Never ما قدرنا / لم نتمكن. | تعذّر حفظ البوت. تغييراتك ما زالت هنا، فحاول مرة أخرى. |
| Something that happened elsewhere (not by us) | Light passive is fine. | حُذف هذا البوت من مكان آخر |
| A bot (third person) | Verb first in sentences; a status line may lead with the subject. | توقّف البوت: انقطع الاتصال. / البوت يكتب… |
| Empty states | لا النافية للجنس + next step. | لا محادثات بعد. أول رسالة تكتبها تبدأ محادثة. |
| Conditions | إذا for expected, إن for unlikely; عندما only for time. | إن كانت له محادثات فستبقى… |

Banned: تم + مصدر (اكتمل is fine for real completion), قم بـ، الخاص بك، بنجاح، يرجى on routine steps، هناك at the start، بشكل + صفة، عندما as a condition، من أجل where لـ works، افتراضي for "default" (use تلقائي)، يستغرق (use يحتاج or a noun such as مدة).

## 3. Punctuation, digits, tokens

- Arabic comma `،` and semicolon `؛`; quotes `«»` around names (`«{name}»`).
- No em dash `—` in Arabic sentences; use `،`, a colon or two sentences. The lone `—` in an empty table cell (`usageNoValueMark`) is a mark, not prose.
- No `/` for alternatives; use أو. `{count} / {max}` counters are fine.
- One `!` at most, and the i18n test forbids any in Arabic. `…` only on in-progress states (نحمّل المحادثات…).
- **Digits: Western (0-9) in both languages.** Numbers are formatted in code (`ar-u-nu-latn`, `en-US`), never in the copy; Arabic-Indic digits are a future setting (BRAND.md §4). Percent uses the Arabic sign with Latin digits: `{percent}٪`.
- Keep every `{placeholder}`, key name, product name (Claude Code, PowerShell, OTel, Opus) and keyboard key (Enter, Ctrl+K) exactly.

## 4. Counts and plurals

Arabic needs five forms (1، 2، 3-10، 11-99، 100+). Choose one of:

1. **Count-neutral wording** (default): put the number after a label so no noun agrees with it. `النتائج: {count}`، `{day}: {cost}، التوكنات {tokens}، التشغيلات {runs}`.
2. **Plural keys** when the number must sit next to its noun, picked by `Intl.PluralRules('ar')` (it looks at the last two digits). New keys use the suffixes `One`, `Two`, `Few` (3-10, 103…), `Many` (11-99, 250…) and `Other` (0, 100, 200…), as `routineEveryHours*` does through `countWords()` in `src/routines/schedule.ts`. Older keys map their forms with `pluralKey()` in `src/i18n/plural.ts`; the reply chip reads: توكن واحد، توكنان، 5 توكنات، 15 توكنًا، 100 توكن، 250 توكنًا، 1.2K توكن (a compact number reads as ألف/مليون, so it takes `other`). For one and two the Arabic noun stands alone (دقيقة، دقيقتين), without the digit. English repeats its plural text under the extra keys.
3. **Fixed numbers** may be written in agreement: `في سمائك 8 كواكب`، `آخر {days} يومًا` (main always sends 14 days; revisit if that changes).

Core text built in code follows the same table (`arCount` in `packages/core/src/routines/parse-schedule.ts`: ساعة، ساعتين، 3 ساعات، 15 ساعة، 103 ساعات).

## 5. Terminology

One term per concept. Use these, in these forms.

| Concept (en) | Arabic | Notes |
|---|---|---|
| Majarra | مجرة | Never translated or transliterated in Arabic copy. |
| Bot / bots | بوت / بوتات | The functional word. Not وكيل، not مساعد. |
| Planet | كوكب / كواكب | A bot as drawn in the sky. |
| Room | غرفة / غرف | The functional word in labels, buttons, errors. |
| Constellation | كوكبة | A room as drawn in the sky (editor title, creation toast, onboarding). Not كوكبات in prose for one room. |
| Your sky | سماؤك | Not سماك. |
| The Sun (you) | الشمس | The memory entry point at the top of the rail. |
| Suhail | سهيل | The guide. Speaks for the app; never a bot. |
| Lead (room) | القائد | |
| Member | عضو / أعضاء | |
| Conversation / thread / chat | محادثة / محادثات | One word for all three. |
| Message | رسالة | Message box: مربع الرسالة. |
| Reply | رد | |
| Run | تشغيل / تشغيلات | One bot turn from send to end. |
| Step (in a run) | خطوة | |
| Tool | أداة | |
| Approval (ask) | موافقة؛ the bot يستأذنك | Buttons: اسمح / ارفض. |
| Risky step | خطوة خطرة | |
| Engine | المحرك | Claude Code by name when it matters. |
| Model | النموذج | Default model: النموذج التلقائي. |
| Memory | الذاكرة؛ ما تتذكره مجرة | Remember: نتذكّر. Forget: انسَ / نسيناها. A single item: ذكرى. |
| Earlier version | نسخة سابقة | |
| Usage | الاستهلاك | |
| Tokens | توكن / توكنات | Loanword, kept. |
| Cost | التكلفة | |
| Cache | الكاش | Not الذاكرة (that is Memory). |
| Daily cap / budget | الحد اليومي | One term for bot, room and app caps; "spending" = الصرف. Not الميزانية. |
| Reaches the cap | بلغ حده اليومي | Resets: يتجدد الحد منتصف الليل. |
| Stop all bots | أوقف كل البوتات | |
| Routine | مهمة مجدولة / مهام مجدولة | Rail, palette, buttons and notices say مهمة مجدولة; inside the routine editor and its notices plain المهمة refers back to it. Feminine: تعمل، توقّفت. Not روتين، not مهمة alone in a list or a "New" label. |
| Comet | مذنّب | A routine as drawn in the sky (editor title أطلق مذنّبًا جديدًا, creation toast). |
| Missed time / catch up | فاتها موعد / تعوّض الموعد | |
| Command palette | لوحة الأوامر | |
| Rail | الشريط | |
| Onboarding / welcome | الترحيب | |
| Starter team | فريق البداية | Seeded bots: المساعد، الباحث، مشغّل الحاسوب. |
| Settings | الإعدادات | |
| Try again | حاول مرة أخرى | Not جرّب مرة ثانية. |

## 6. Before you ship a string

1. It helps the person do or understand something now.
2. Read it aloud: would an educated Arabic speaker write it in a product today?
3. Gender, voice (نحن / تعذّر) and terminology match the tables above.
4. Placeholders and plural keys are intact; counts read right for 1, 2, 5, 15, 100.
5. Both `ar.json` and `en.json` have the key, and tests read the copy from `ar.json` instead of repeating it.
