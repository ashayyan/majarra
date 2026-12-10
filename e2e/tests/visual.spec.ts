import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// P0-Q3: RTL visual baseline of the real shell, rendered inside Electron.
// Baselines are Windows-only (e2e/tests/__screenshots__/**-win32.png): fonts and
// antialiasing differ per OS, and Windows is the ship target. Update them on purpose with
// `pnpm --filter @majarra/e2e e2e --update-snapshots` on Windows, or from the CI artifact.

const here = path.dirname(fileURLToPath(import.meta.url));
const mainDir = path.resolve(here, '..', '..', 'apps', 'desktop', 'main');
const electronPath = createRequire(path.join(mainDir, 'package.json'))('electron') as string;

const THEME_KEY = 'majarra.theme';
const THEMES = ['dark', 'light'] as const;
const WIDTHS = [1280, 360] as const;
const HEIGHT = 800;

let app: ElectronApplication;
let page: Page;

test.describe.configure({ mode: 'serial' });
test.skip(process.platform !== 'win32', 'RTL snapshot baselines are recorded on Windows only');

test.beforeAll(async () => {
  if (!existsSync(path.join(mainDir, 'dist', 'main.cjs'))) {
    throw new Error('apps/desktop/main/dist/main.cjs missing: run `pnpm -r --if-present build` first');
  }
  app = await electron.launch({ executablePath: electronPath, args: [mainDir], timeout: 30_000 });
  page = await app.firstWindow();
  await page.waitForLoadState('load');
});

test.afterAll(async () => {
  // Leave the brand default behind for whatever launches this profile next.
  await page?.evaluate((key) => window.localStorage.setItem(key, 'dark'), THEME_KEY).catch(() => undefined);
  await app?.close();
});

async function settle(theme: (typeof THEMES)[number], width: number): Promise<void> {
  await page.setViewportSize({ width, height: HEIGHT });
  await page.evaluate(([key, value]) => window.localStorage.setItem(key, value), [THEME_KEY, theme] as const);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  // The thread list asks main over IPC; shoot only once it has answered.
  await expect(page.locator('section.threads')).toHaveAttribute('aria-busy', 'false');
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  expect(await page.evaluate(() => window.innerWidth)).toBe(width);
}

for (const theme of THEMES) {
  for (const width of WIDTHS) {
    test(`shell ${theme} ${width}px matches the RTL baseline`, async () => {
      await settle(theme, width);
      // No sideways page scroll at any width (BRAND.md layout rule).
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await expect(page).toHaveScreenshot(`shell-${theme}-${width}.png`, { fullPage: true });
    });
  }
}
