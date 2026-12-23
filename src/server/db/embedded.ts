import EmbeddedPostgres from 'embedded-postgres';
import fs from 'node:fs';

export interface EmbeddedPostgresHandle {
  connectionString: string;
  stop: () => Promise<void>;
}

/**
 * Boots a real local Postgres server (no Docker required) for dev/test use.
 * Used because this machine has neither Docker nor a system Postgres install.
 */
export async function startEmbeddedPostgres(opts: {
  databaseDir: string;
  port: number;
  user?: string;
  password?: string;
  database: string;
  freshStart?: boolean;
}): Promise<EmbeddedPostgresHandle> {
  const user = opts.user ?? 'krikbuzz';
  const password = opts.password ?? 'krikbuzz';

  if (opts.freshStart && fs.existsSync(opts.databaseDir)) {
    fs.rmSync(opts.databaseDir, { recursive: true, force: true });
  }

  const pg = new EmbeddedPostgres({
    databaseDir: opts.databaseDir,
    port: opts.port,
    user,
    password,
    persistent: true,
    authMethod: 'password',
    onLog: () => {},
    onError: () => {},
  });

  const alreadyInitialised = fs.existsSync(opts.databaseDir) && fs.readdirSync(opts.databaseDir).length > 0;
  if (!alreadyInitialised) {
    await pg.initialise();
  }
  await pg.start();

  const databases = await listDatabases(pg);
  if (!databases.includes(opts.database)) {
    await pg.createDatabase(opts.database);
  }

  const connectionString = `postgres://${user}:${password}@127.0.0.1:${opts.port}/${opts.database}`;

  return {
    connectionString,
    stop: () => pg.stop(),
  };
}

async function listDatabases(pg: EmbeddedPostgres): Promise<string[]> {
  const client = pg.getPgClient();
  await client.connect();
  try {
    const result = await client.query<{ datname: string }>('select datname from pg_database');
    return result.rows.map((row: { datname: string }) => row.datname);
  } finally {
    await client.end();
  }
}
