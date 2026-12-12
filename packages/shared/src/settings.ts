import { z } from 'zod';

/** UI languages (D21). English and Arabic are equal; Arabic is right-to-left. */
export const LOCALES = Object.freeze(['ar', 'en'] as const);

export const localeSchema = z.enum(LOCALES);

export type Locale = z.output<typeof localeSchema>;

/** Answer of settings.getLocale and settings.setLocale: the locale now in effect. */
export interface LocaleResponse {
  locale: Locale;
}

/**
 * First-run onboarding (P5-F2), in order: meet Suhail, connect the engine, the starter team,
 * the first message. Main keeps where the person is, so a window closed mid-way resumes there.
 */
export const ONBOARDING_STEPS = Object.freeze(['meet', 'engine', 'team', 'message'] as const);

export const onboardingStepSchema = z.enum(ONBOARDING_STEPS);

export type OnboardingStep = z.output<typeof onboardingStepSchema>;

/** settings.setOnboarding's payload and both channels' answer: done once finished or skipped. */
export const onboardingStateSchema = z.strictObject({ done: z.boolean(), step: onboardingStepSchema });

export type OnboardingState = z.output<typeof onboardingStateSchema>;

/**
 * Whether bots may bring each other in (P12-H5): an @mention in one bot's reply starts that bot's
 * turn. On by default. Off, only the person's own @mentions start a bot.
 */
export const botToBotSettingSchema = z.strictObject({ on: z.boolean() });

/** settings.setBotToBot's payload and both channels' answer. */
export type BotToBotSetting = z.output<typeof botToBotSettingSchema>;

/**
 * P12-F3: which moments show a notification on this PC, and quiet hours when none show. The
 * phone keeps its own switch (P11-B2). All on, with no quiet hours, by default.
 */
export const NOTIFY_KINDS = ['jobs', 'followUps', 'offers', 'brief'] as const;
export type NotifyKind = (typeof NOTIFY_KINDS)[number];

const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const notificationSettingsSchema = z.strictObject({
  jobs: z.boolean(),
  followUps: z.boolean(),
  offers: z.boolean(),
  brief: z.boolean(),
  /** Local times; `from` after `to` runs past midnight. */
  quiet: z
    .strictObject({ from: clockTime, to: clockTime })
    .refine((q) => q.from !== q.to, { message: 'Quiet hours need a start and an end' })
    .nullable(),
});

/** settings.setNotifications' payload and both channels' answer. */
export type NotificationSettings = z.output<typeof notificationSettingsSchema>;

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = Object.freeze({
  jobs: true,
  followUps: true,
  offers: true,
  brief: true,
  quiet: null,
});
