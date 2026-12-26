import { workerDatabase } from './workers.js';

// Runs in the worker before each test file: point it at its own database.
const url = new URL(process.env.DATABASE_URL!);
url.pathname = `/${workerDatabase(process.env.VITEST_POOL_ID ?? '1')}`;
process.env.DATABASE_URL = url.toString();
