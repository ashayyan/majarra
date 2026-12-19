import { z } from 'zod';

/**
 * Majarra's own browser over IPC (P11-B9). Every bot has a browser of its own (its own session
 * partition, its own tabs); a chat with no bot uses the shared one (botId null). The renderer
 * watches the browser of the bot whose chat is open and passes control to and from the person.
 * While the person holds control it may also ask main to go back, forward, reload, paste, open an
 * address or switch tabs; main judges every address and refuses all of it while a bot drives.
 */

export const BROWSER_CONTROLS = Object.freeze(['bot', 'person', 'stopped'] as const);
export type BrowserControlState = (typeof BROWSER_CONTROLS)[number];

export const BROWSER_URL_MAX = 2048;
export const BROWSER_STEP_MAX = 200;
export const BROWSER_TITLE_MAX = 300;
/** The largest coordinate or size the view is placed at, in CSS pixels. */
export const BROWSER_PLACE_MAX = 10_000;
/** The most tabs one bot's browser keeps open. */
export const BROWSER_TABS_MAX = 8;
/** Tab ids count up from 1 for the life of the app. */
export const BROWSER_TAB_ID_MAX = 1_000_000;

/** Whose browser: a bot's id, or null (or absent) for the shared one of chats with no bot. */
const botRef = { botId: z.uuid().nullable().optional() };

export const browserTabSchema = z.strictObject({
  id: z.number().int().min(1).max(BROWSER_TAB_ID_MAX),
  url: z.string().max(BROWSER_URL_MAX),
  title: z.string().max(BROWSER_TITLE_MAX),
  active: z.boolean(),
});
export type BrowserTabView = z.infer<typeof browserTabSchema>;

export const browserStateSchema = z.strictObject({
  /** False until the bot first opens a page, and again after its browser is closed or cleared. */
  open: z.boolean(),
  url: z.string().max(BROWSER_URL_MAX),
  control: z.enum(BROWSER_CONTROLS),
  /** What the person was asked to do, while they hold control. */
  step: z.string().max(BROWSER_STEP_MAX).nullable(),
  /** Whose browser this is (null: the shared one). */
  botId: z.uuid().nullable(),
  /** The open tab's title. */
  title: z.string().max(BROWSER_TITLE_MAX),
  tabs: z.array(browserTabSchema).max(BROWSER_TABS_MAX),
  canGoBack: z.boolean(),
  canGoForward: z.boolean(),
});
export type BrowserState = z.infer<typeof browserStateSchema>;

const coord = z.number().int().min(0).max(BROWSER_PLACE_MAX);

/** What the person may do in the page while they hold control. */
export const BROWSER_ACTIONS = Object.freeze(['back', 'forward', 'reload', 'paste', 'go', 'newTab', 'switchTab', 'closeTab'] as const);
export type BrowserAction = (typeof BROWSER_ACTIONS)[number];

/** Why main did not do a person's action. */
export const BROWSER_ACT_PROBLEMS = Object.freeze(['not-in-control', 'address', 'tab-limit', 'unknown-tab', 'closed'] as const);
export type BrowserActProblem = (typeof BROWSER_ACT_PROBLEMS)[number];

export const browserRequestSchemas = {
  // The bot's browser as it is now.
  'browser.get': z.strictObject({ ...botRef }),
  // The person takes control; every action of that bot in its browser waits until they hand back.
  'browser.takeControl': z.strictObject({ ...botRef }),
  // The person hands back; the bot resumes on the same page and is told what changed.
  'browser.handBack': z.strictObject({ ...botRef }),
  // Close the bot's pages and end what it was doing there. Its sign-ins stay.
  'browser.close': z.strictObject({ ...botRef }),
  // Where the view sits in the window, or hidden. Only this bot's browser shows; every other hides.
  'browser.place': z.strictObject({
    ...botRef,
    visible: z.boolean(),
    x: coord,
    y: coord,
    width: coord,
    height: coord,
  }),
  // The person, holding control: back, forward, reload, paste, an address, or a tab.
  'browser.act': z.strictObject({
    ...botRef,
    action: z.enum(BROWSER_ACTIONS),
    url: z.string().min(1).max(BROWSER_URL_MAX).optional(),
    tabId: z.number().int().min(1).max(BROWSER_TAB_ID_MAX).optional(),
  }),
  // Close the bot's pages and forget everything its browser kept: cookies, sign-ins, storage.
  'browser.clear': z.strictObject({ ...botRef }),
} as const;

export const browserResponseSchemas = {
  'browser.get': browserStateSchema,
  'browser.takeControl': browserStateSchema,
  'browser.handBack': browserStateSchema,
  'browser.close': browserStateSchema,
  'browser.place': z.strictObject({ placed: z.boolean() }),
  'browser.act': z.strictObject({
    done: z.boolean(),
    problem: z.enum(BROWSER_ACT_PROBLEMS).nullable(),
    view: browserStateSchema,
  }),
  'browser.clear': browserStateSchema,
} as const;

export type BrowserChannel = keyof typeof browserRequestSchemas;
export type BrowserPlaceResponse = z.output<(typeof browserResponseSchemas)['browser.place']>;
export type BrowserActResponse = z.output<(typeof browserResponseSchemas)['browser.act']>;
