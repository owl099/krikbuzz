import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['./tests/setup/global-setup.ts'],
    // All test files share one embedded Postgres instance; running them
    // serially avoids cross-file truncate/insert races on shared tables.
    fileParallelism: false,
    testTimeout: 15000,
    hookTimeout: 30000,
  },
});
