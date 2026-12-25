import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Many tests here use real files, git and SQLite, which wait for the disk. On GitHub's Windows
    // machines the disk can stall for several seconds, past Vitest's own limit of 5 seconds. Tests
    // that promise a speed measure it themselves; this limit only ends a test that hangs.
    testTimeout: 20_000,
  },
});
