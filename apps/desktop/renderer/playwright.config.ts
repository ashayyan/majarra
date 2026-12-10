import { defineConfig, devices } from '@playwright/test';

// Browser smoke for the renderer build (P0-F1). QA's Electron harness (P0-Q2) replaces this once P0-B3 lands.
export default defineConfig({
  testDir: './smoke',
  outputDir: './test-results',
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:4173', ...devices['Desktop Chrome'] },
  webServer: {
    // Use the package scripts: `npx vite` resolves the wrong bin path on Windows (found by QA on CI).
    command: 'pnpm build && pnpm preview --host 127.0.0.1',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
