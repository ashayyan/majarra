import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Real files and SQLite here wait for the disk: see packages/core/vitest.config.ts.
  test: { testTimeout: 20_000 },
});
