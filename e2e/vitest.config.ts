import { defineConfig } from 'vitest/config';

// Unit checks for QA fixtures. Playwright owns tests/, so Vitest only looks in unit/.
export default defineConfig({
  test: { include: ['unit/**/*.test.ts'] },
});
