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
