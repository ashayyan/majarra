import { expect, test, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from '../launch-app.js';

// P0-Q3: visual baseline of the real shell, rendered inside Electron. UX-7: Arabic (RTL) and
// English (LTR), each dark and light at 1280 and 360 px.
// Baselines are Windows-only (e2e/tests/__screenshots__/**-win32.png): fonts and
// antialiasing differ per OS, and Windows is the ship target. Update them on purpose with
// `pnpm --filter @majarra/e2e e2e --update-snapshots` on Windows, or from the CI artifact.
// P1-Q2: the app runs on a fresh temporary profile (launch-app.ts), so the baseline always
// shows an empty store and the theme written below never reaches the real profile.

const THEME_KEY = 'majarra.theme';
const THEMES = ['dark', 'light'] as const;
const WIDTHS = [1280, 360] as const;
const LOCALES = [
  ['ar', 'rtl'],
  ['en', 'ltr'],
] as const;
const HEIGHT = 800;

type Locale = (typeof LOCALES)[number][0];

let launched: LaunchedApp | null = null;
let launchedLocale: Locale | null = null;
let page: Page;

test.describe.configure({ mode: 'serial' });
test.skip(process.platform !== 'win32', 'Snapshot baselines are recorded on Windows only');

test.afterAll(async () => {
  // Deletes the temporary profile, theme and all.
  await launched?.close();
});

/** One app per locale: the saved locale is read at launch. */
async function appIn(locale: Locale): Promise<void> {
  if (launched !== null && launchedLocale === locale) return;
  await launched?.close();
  launched = await launchApp({ locale });
  launchedLocale = locale;
  page = launched.page;
  await page.waitForLoadState('load');
}

async function settle(theme: (typeof THEMES)[number], width: number, dir: 'rtl' | 'ltr'): Promise<void> {
  await page.setViewportSize({ width, height: HEIGHT });
  // P2-F1: the galaxy's orbits step on a timer; reduced motion holds the sky at its first frame,
  // so the baseline does not depend on when the shot was taken.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // The home screen greets by the hour (morning before noon, evening after), so the clock is
  // held at a fixed afternoon; otherwise a run after midnight shows another greeting than the
  // baseline. Timers keep running, only Date is fixed.
  await page.clock.setFixedTime(new Date(2026, 0, 15, 15, 0, 0));
  await page.evaluate(([key, value]) => window.localStorage.setItem(key, value), [THEME_KEY, theme] as const);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('dir', dir);
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  // The thread list asks main over IPC; shoot only once it has answered.
  await expect(page.locator('section.threads')).toHaveAttribute('aria-busy', 'false');
  // P1-F4b: the engine gate asks main for engine.detect; shoot only once it has answered,
  // so the connect card (not_installed on a clean runner) is in or out for good.
  await expect(page.locator('[data-testid="engine-gate"]')).toHaveAttribute('aria-busy', 'false');
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  // The brand fonts were in before the first render (renderer/src/startFonts.ts), so no text, the
  // model drop-down's closed value included, was laid out in a fallback font first and left a
  // pixel off. 'late' would mean the start guard ran out, which the baseline must not hide.
  await expect(page.locator('html')).toHaveAttribute('data-fonts', 'ready');
  // The composer's cost line under the model drop-down sets that column's width and height; it
  // comes from a separate IPC read, so shoot only once it is in.
  await expect(page.getByTestId('run-cost')).toHaveCount(1);
  // The window opens under wherever the runner's real pointer is, which can hover a rail row.
  // Park the pointer on the title bar's top edge, where nothing reacts to it.
  await page.mouse.move(Math.round(width / 2), 1);
  expect(await page.evaluate(() => window.innerWidth)).toBe(width);
}

for (const [locale, dir] of LOCALES) {
  for (const theme of THEMES) {
    for (const width of WIDTHS) {
      test(`shell ${locale} ${theme} ${width}px matches the ${dir.toUpperCase()} baseline`, async () => {
        await appIn(locale);
        await settle(theme, width, dir);
        // No sideways page scroll at any width (BRAND.md layout rule).
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        await expect(page).toHaveScreenshot(`shell-${locale}-${theme}-${width}.png`, { fullPage: true });
      });
    }
  }
}
