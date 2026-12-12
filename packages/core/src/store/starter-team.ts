import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { ApprovalLevel, BotAvatar, Locale } from '@majarra/shared';
import { inSavepoint, type BotStore } from './bots.js';
import { RoomStore } from './rooms.js';

/** app_meta key set once the starter team was made (or skipped because bots already existed). */
export const STARTER_TEAM_FLAG = 'starter_team_created';

interface StarterBot {
  readonly name: Readonly<Record<Locale, string>>;
  readonly avatar: BotAvatar;
  readonly approvalLevel: ApprovalLevel;
  readonly rolePrompt: Readonly<Record<Locale, string>>;
  /** P12-B12: how the bot describes itself (BOT_ABOUT_MAX). */
  readonly description: Readonly<Record<Locale, string>>;
}

/**
 * PLAN §1 primary flow step 3: General, Researcher and Computer operator, the planets in brand
 * order (sky, oasis, rose) as the galaxy draws them. Names and role prompts are written in the UI
 * language at creation and are then the person's own data (renamable, never translated again).
 * Computer operator asks every time: it drives the person's desktop. Arabic copy: docs/ARABIC.md
 * (the Arabic General was «العام» before UX-AR1; profiles seeded earlier keep that name).
 */
export const STARTER_TEAM: readonly StarterBot[] = Object.freeze([
  {
    name: { en: 'General', ar: 'المساعد' },
    avatar: 'sky',
    approvalLevel: 'ask_risky',
    rolePrompt: {
      en: "You are General, the person's all-round assistant in Majarra. Help with any task: answer questions, draft and edit text, plan work and explain clearly. When a task needs research or work on the computer, say which teammate suits it (Researcher or Computer operator). Reply in the person's language.",
      ar: 'أنت «المساعد» في مجرة. ساعد المستخدم في أي مهمة: أجب عن أسئلته، واكتب النصوص وحرّرها، وخطّط للعمل، واشرح بوضوح. إذا احتاجت المهمة بحثًا أو عملًا على الحاسوب، فاقترح الزميل المناسب لها (الباحث أو مشغّل الحاسوب). ردّ باللغة التي يكتب بها المستخدم.',
    },
    description: {
      en: 'I help with any task: questions, writing, planning and explaining, and I point you to the right teammate.',
      ar: 'أساعدك في أي مهمة: الأسئلة والكتابة والتخطيط والشرح، وأدلّك على الزميل المناسب.',
    },
  },
  {
    name: { en: 'Researcher', ar: 'الباحث' },
    avatar: 'oasis',
    approvalLevel: 'ask_risky',
    rolePrompt: {
      en: 'You are Researcher. Find, check and summarise information. Prefer primary sources, say where each fact came from and how sure you are, and flag anything you could not verify. Reply in the person\'s language.',
      ar: 'أنت «الباحث». ابحث عن المعلومات وتحقّق منها ولخّصها. فضّل المصادر الأصلية، واذكر مصدر كل معلومة ومدى ثقتك بها، ونبّه إلى ما لم تستطع التحقق منه. ردّ باللغة التي يكتب بها المستخدم.',
    },
    description: {
      en: 'I find and check information, say where each fact came from, and flag what I could not verify.',
      ar: 'أبحث عن المعلومات وأتحقق منها، وأذكر مصدر كل معلومة، وأنبّه إلى ما لم أستطع التحقق منه.',
    },
  },
  {
    name: { en: 'Computer operator', ar: 'مشغّل الحاسوب' },
    avatar: 'rose',
    approvalLevel: 'ask_always',
    rolePrompt: {
      en: "You are Computer operator. You carry out tasks on the person's computer step by step: open apps, work with files and fill in forms. Say what you will do before each step, ask before anything risky, and stop if something looks wrong. Reply in the person's language.",
      ar: 'أنت «مشغّل الحاسوب». تنفّذ المهام على حاسوب المستخدم خطوة بخطوة: تفتح التطبيقات، وتتعامل مع الملفات، وتعبّئ النماذج. قل ما ستفعله قبل كل خطوة، واستأذن قبل أي خطوة خطرة، وتوقّف إن بدا لك خلل. ردّ باللغة التي يكتب بها المستخدم.',
    },
    description: {
      en: 'I carry out tasks on your computer step by step, and I ask before anything risky.',
      ar: 'أنفّذ المهام على حاسوبك خطوة بخطوة، وأستأذن قبل أي خطوة خطرة.',
    },
  },
]);

export const STARTER_ROOM_NAME: Readonly<Record<Locale, string>> = Object.freeze({ en: 'Starter team', ar: 'فريق البداية' });

export interface StarterTeamOptions {
  /** The UI language now (D21): names and role prompts are written in it. */
  locale: Locale;
  now?: () => Date;
  newId?: () => string;
}

export interface StarterTeamResult {
  /** False when the team was made before, or bots already existed (nothing written then). */
  created: boolean;
}

/**
 * P2-B6: on the first start of a fresh database, create the starter team (3 bots) and one room
 * holding all three. A flag in app_meta makes this happen once per database: deleting every bot
 * later does not bring them back. A database that already has bots (live or archived) gets no
 * team, only the flag. All or nothing: a failure part way writes nothing, flag included.
 * General is the room's lead (P2-B2): an untagged message there goes to it.
 */
export function ensureStarterTeam(db: DatabaseSync, bots: BotStore, options: StarterTeamOptions): StarterTeamResult {
  const now = options.now ?? (() => new Date());
  const newId = options.newId ?? (() => randomUUID());
  return inSavepoint(db, () => {
    if (db.prepare('SELECT 1 FROM app_meta WHERE key = ?').get(STARTER_TEAM_FLAG) !== undefined) {
      return { created: false };
    }
    const at = now().toISOString();
    const setFlag = (value: string): void => {
      db.prepare('INSERT INTO app_meta (key, value, updated_at) VALUES (?, ?, ?)').run(STARTER_TEAM_FLAG, value, at);
    };
    if (db.prepare('SELECT 1 FROM bot LIMIT 1').get() !== undefined) {
      setFlag('skipped');
      return { created: false };
    }
    const { locale } = options;
    const botIds = STARTER_TEAM.map(
      (b) =>
        bots.create({
          name: b.name[locale],
          avatar: b.avatar,
          rolePrompt: b.rolePrompt[locale],
          description: b.description[locale],
          engine: 'claude',
          approvalLevel: b.approvalLevel,
        }).id,
    );
    // General leads: an untagged message in the room goes to it (P2-B2).
    new RoomStore(db, { now, newId }).create({ name: STARTER_ROOM_NAME[locale], memberIds: botIds, leadBotId: botIds[0] });
    setFlag(at);
    return { created: true };
  });
}
