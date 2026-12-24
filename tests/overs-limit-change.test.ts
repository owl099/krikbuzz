import { describe, expect, it, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { ensureMatchRow } from '../src/server/simulator/bowl.js';
import { matches } from '../src/server/db/schema.js';
import { getTestDb, truncateAll } from './setup/db.js';
import { testConfig } from './fixtures/roster.js';

const MATCH_ID = 'overs-change-match';

describe('ensureMatchRow: overs_limit changing between deploys', () => {
  const { db, close } = getTestDb();

  beforeEach(async () => {
    await truncateAll(db);
  });

  it('leaves an existing match alone when the overs limit matches the config', async () => {
    await ensureMatchRow(db, MATCH_ID, testConfig(5));
    await db.update(matches).set({ round: 3, innings: 2, target: 77 }).where(eq(matches.id, MATCH_ID));

    await ensureMatchRow(db, MATCH_ID, testConfig(5));

    const row = await db.query.matches.findFirst({ where: eq(matches.id, MATCH_ID) });
    expect(row).toMatchObject({ oversLimit: 5, round: 3, innings: 2, target: 77 });
  });

  it('updates the overs limit and starts a fresh round when the config changes', async () => {
    await ensureMatchRow(db, MATCH_ID, testConfig(5));
    await db.update(matches).set({ round: 3, innings: 2, target: 77 }).where(eq(matches.id, MATCH_ID));

    await ensureMatchRow(db, MATCH_ID, testConfig(20)); // the deployed config now says 20 overs

    const row = await db.query.matches.findFirst({ where: eq(matches.id, MATCH_ID) });
    expect(row).toMatchObject({ oversLimit: 20, round: 4, innings: 1, target: null, status: 'live' });
  });

  it('creates the row fresh at round 0 when the match has never existed', async () => {
    await ensureMatchRow(db, MATCH_ID, testConfig(20));
    const row = await db.query.matches.findFirst({ where: eq(matches.id, MATCH_ID) });
    expect(row).toMatchObject({ oversLimit: 20, round: 0, innings: 1, target: null });
  });
});
