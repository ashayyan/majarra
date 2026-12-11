import { z } from 'zod';

/**
 * Majarra's own browser over IPC (P11-B9). The renderer only watches it and passes control to
 * and from the person: it never sends an address, a click or text for the page. Where the view
 * sits in the window is the one thing it sets.
 */

export const BROWSER_CONTROLS = Object.freeze(['bot', 'person', 'stopped'] as const);
export type BrowserControlState = (typeof BROWSER_CONTROLS)[number];

export const BROWSER_URL_MAX = 2048;
export const BROWSER_STEP_MAX = 200;
/** The largest coordinate or size the view is placed at, in CSS pixels. */
export const BROWSER_PLACE_MAX = 10_000;

export const browserStateSchema = z.strictObject({
  /** False until a bot first opens a page, and again after the browser is closed. */
  open: z.boolean(),
  url: z.string().max(BROWSER_URL_MAX),
  control: z.enum(BROWSER_CONTROLS),
  /** What the person was asked to do, while they hold control. */
  step: z.string().max(BROWSER_STEP_MAX).nullable(),
});
export type BrowserState = z.infer<typeof browserStateSchema>;

const coord = z.number().int().min(0).max(BROWSER_PLACE_MAX);

export const browserRequestSchemas = {
  // The browser as it is now.
  'browser.get': z.strictObject({}),
  // The person takes control; every bot action waits until they hand back.
  'browser.takeControl': z.strictObject({}),
  // The person hands back; the bot resumes on the same page.
  'browser.handBack': z.strictObject({}),
  // Close the browser and end what it was doing.
  'browser.close': z.strictObject({}),
  // Where the view sits in the window, or hidden.
  'browser.place': z.strictObject({
    visible: z.boolean(),
    x: coord,
    y: coord,
    width: coord,
    height: coord,
  }),
} as const;

export const browserResponseSchemas = {
  'browser.get': browserStateSchema,
  'browser.takeControl': browserStateSchema,
  'browser.handBack': browserStateSchema,
  'browser.close': browserStateSchema,
  'browser.place': z.strictObject({ placed: z.boolean() }),
} as const;

export type BrowserChannel = keyof typeof browserRequestSchemas;
export type BrowserPlaceResponse = z.output<(typeof browserResponseSchemas)['browser.place']>;
