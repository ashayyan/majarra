import { defineConfig } from '@playwright/test';

// P0-Q2: launch smoke for the real Electron main process (apps/desktop/main/dist).
// Build first: `pnpm -r --if-present build`. One worker: the app holds a single-instance lock.
export default defineConfig({
  testDir: './tests',
  globalSetup: './global-setup.ts',
  globalTeardown: './global-teardown.ts',
  timeout: 60_000,
  expect: {
    timeout: 15_000,
    // P0-Q3: zero differing pixels allowed. Per-pixel threshold 0.1 only absorbs colour
    // rounding; any real change (one pixel included) fails.
    toHaveScreenshot: { maxDiffPixels: 0, threshold: 0.1, animations: 'disabled', caret: 'hide', scale: 'css' },
  },
  snapshotPathTemplate: '{testDir}/__screenshots__/{testFileName}/{arg}-{platform}{ext}',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env['CI'],
  outputDir: 'test-results',
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: { trace: 'retain-on-failure', screenshot: 'only-on-failure' },
});
