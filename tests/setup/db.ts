import { sql } from 'drizzle-orm';
import { createDb, type Db } from '../../src/server/db/client.js';

export function getTestDb(): { db: Db; close: () => Promise<void> } {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL not set — did the Vitest global setup run?');
  }
  const { db, sql: client } = createDb(databaseUrl);
  return { db, close: () => client.end() };
}

export async function truncateAll(db: Db) {
  await db.execute(sql`truncate table push_subscriptions, gemini_requests, innings_summaries, chat, predictions, balls, matches, users restart identity cascade`);
}
