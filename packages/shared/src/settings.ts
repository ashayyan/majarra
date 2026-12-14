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
 * P9-F1: ways to save tokens, each off by default until P9-Q2 measures it (ROADMAP R5). Only the
 * switches that are built: the tool-output store (P9-B4) and output trimming (P9-B3). Kept in
 * settings.json as `"toolOutputStore": true` (the key a hand edit used before the switch
 * existed) and `"outputTrim": true`.
 */
export const tokenSavingsSchema = z.strictObject({ toolOutputStore: z.boolean(), outputTrim: z.boolean() });

/** settings.setTokenSavings' payload and both channels' answer. */
export type TokenSavings = z.output<typeof tokenSavingsSchema>;

export const DEFAULT_TOKEN_SAVINGS: TokenSavings = Object.freeze({ toolOutputStore: false, outputTrim: false });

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

/**
 * P5-B6: keep working in the background. With keepWorking on, closing the window hides it and a
 * tray icon stays; bots and routines carry on while this PC is on. startAtLogin starts Majarra
 * with the computer, without showing the window; it needs keepWorking (a hidden window with no
 * tray icon could not be reached). Both off by default.
 */
export const backgroundSettingsSchema = z.strictObject({ keepWorking: z.boolean(), startAtLogin: z.boolean() });

/** settings.setBackground's payload. */
export type BackgroundSettings = z.output<typeof backgroundSettingsSchema>;

export const DEFAULT_BACKGROUND_SETTINGS: BackgroundSettings = Object.freeze({ keepWorking: false, startAtLogin: false });

/**
 * How this PC can start Majarra at sign-in: 'windows' (a Run entry with the background argument),
 * 'mac' (a login item; Majarra stays hidden when macOS says it opened it at login), 'none' (Linux:
 * Electron cannot add a startup entry, so the switch is off and the screen says why).
 */
export const LOGIN_ITEM_KINDS = Object.freeze(['windows', 'mac', 'none'] as const);
export type LoginItemKind = (typeof LOGIN_ITEM_KINDS)[number];

/** Both settings.*Background channels' answer. */
export interface BackgroundSettingsView extends BackgroundSettings {
  readonly loginItem: LoginItemKind;
}

/** The command-line argument a start at sign-in carries on Windows, so the window stays hidden. */
export const BACKGROUND_ARG = '--background';
