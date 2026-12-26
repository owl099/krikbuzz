import { defineConfig } from 'vitest/config';
import { TEST_WORKERS } from './tests/setup/workers.js';

export default defineConfig({
  test: {
    globalSetup: ['./tests/setup/global-setup.ts'],
    // Files run in parallel; each worker has its own database, so they can't
    // truncate or lock each other's tables.
    setupFiles: ['./tests/setup/per-worker-db.ts'],
    pool: 'forks',
    minWorkers: 1,
    maxWorkers: TEST_WORKERS,
    testTimeout: 15000,
    hookTimeout: 30000,
  },
});
