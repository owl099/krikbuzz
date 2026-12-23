import 'dotenv/config';
import { startEmbeddedPostgres } from '../src/server/db/embedded.js';
import { runMigrations } from '../src/server/db/migrate.js';

/**
 * Runs a real local Postgres for development, since this machine has neither
 * Docker nor a system Postgres install. Leave this running in its own
 * terminal; point DATABASE_URL (see .env.example) at the printed connection
 * string.
 */
const handle = await startEmbeddedPostgres({
  databaseDir: '.pgdata',
  port: 5433,
  database: 'krikbuzz',
});

await runMigrations(handle.connectionString);

console.log(`Postgres is running: ${handle.connectionString}`);
console.log('Press Ctrl+C to stop.');

process.on('SIGINT', async () => {
  await handle.stop();
  process.exit(0);
});
