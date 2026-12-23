import { startEmbeddedPostgres } from '../../src/server/db/embedded.js';
import { runMigrations } from '../../src/server/db/migrate.js';

/**
 * Boots a fresh, real local Postgres for the whole test run (no Docker/system
 * Postgres on this machine). A fresh data directory every run keeps tests
 * independent of migration history drift.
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

  return async () => {
    await handle.stop();
  };
}
