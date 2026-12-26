import postgres from 'postgres';
import { startEmbeddedPostgres } from '../../src/server/db/embedded.js';
import { runMigrations } from '../../src/server/db/migrate.js';
import { TEST_WORKERS, workerDatabase } from './workers.js';

/**
 * Boots a fresh, real local Postgres for the whole test run (no Docker/system
 * Postgres on this machine). A fresh data directory every run keeps tests
 * independent of migration history drift.
 *
 * Every Vitest worker gets its own database, copied from the migrated one, so
 * test files can run at the same time without truncating each other's tables
 * (advisory locks are per database too). See per-worker-db.ts.
 */
export default async function setup() {
  const handle = await startEmbeddedPostgres({
    databaseDir: '.pgdata-test',
    port: 5434,
    database: 'krikbuzz_test',
    freshStart: true,
  });

  await runMigrations(handle.connectionString);
  process.env.DATABASE_URL = handle.connectionString;

  const adminUrl = new URL(handle.connectionString);
  adminUrl.pathname = '/postgres';
  const admin = postgres(adminUrl.toString(), { max: 1 });
  for (let id = 1; id <= TEST_WORKERS; id++) {
    await admin.unsafe(`create database ${workerDatabase(id)} template krikbuzz_test`);
  }
  await admin.end();

  return async () => {
    await handle.stop();
  };
}
