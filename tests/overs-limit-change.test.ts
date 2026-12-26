import { describe, expect, it, beforeEach, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { ensureMatchRow } from '../src/server/simulator/bowl.js';
import { startSimulator } from '../src/server/simulator/runner.js';
import { WsHub } from '../src/server/ws/hub.js';
import { matches } from '../src/server/db/schema.js';
import { getTestDb, truncateAll } from './setup/db.js';
import { testConfig } from './fixtures/roster.js';

const MATCH_ID = 'overs-change-match';

describe('ensureMatchRow: the overs limit or the team lists changing between deploys', () => {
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

  it('starts a fresh round when a team list changes, once', async () => {
    const before = testConfig(20);
    const after = { ...before, teamB: { ...before.teamB, bowlers: [...before.teamB.bowlers, 'B3'] } };
    await ensureMatchRow(db, MATCH_ID, before);
    await db.update(matches).set({ round: 3, innings: 2, target: 77 }).where(eq(matches.id, MATCH_ID));

    await ensureMatchRow(db, MATCH_ID, after);
    await ensureMatchRow(db, MATCH_ID, after); // a plain restart changes nothing
    const row = await db.query.matches.findFirst({ where: eq(matches.id, MATCH_ID) });
    expect(row).toMatchObject({ round: 4, innings: 1, target: null });
  });

  it('starts a fresh round for a match saved before team lists were', async () => {
    await ensureMatchRow(db, MATCH_ID, testConfig(20));
    await db.update(matches).set({ round: 3, roster: null }).where(eq(matches.id, MATCH_ID));
    await ensureMatchRow(db, MATCH_ID, testConfig(20));
    expect((await db.query.matches.findFirst({ where: eq(matches.id, MATCH_ID) }))!.round).toBe(4);
  });

  it('a new server waits for the old one to stop before it starts the new round', async () => {
    const databaseUrl = process.env.DATABASE_URL!;
    const hub = new WsHub(async () => []);
    const before = testConfig(20);
    const after = { ...before, teamB: { ...before.teamB, bowlers: [...before.teamB.bowlers, 'B3'] } };
    const round = async () => (await db.query.matches.findFirst({ where: eq(matches.id, MATCH_ID) }))!.round;
    const old = await startSimulator({ databaseUrl, db, hub, matchId: MATCH_ID, config: before, tickMs: 20 });
    const next = await startSimulator({ databaseUrl, db, hub, matchId: MATCH_ID, config: after, tickMs: 60_000, lockRetryMs: 30 });
    try {
      expect([old.isRunning, next.isRunning, await round()]).toEqual([true, false, 0]);
      await old.stop();
      await vi.waitFor(() => expect(next.isRunning).toBe(true), 3000);
      expect(await round()).toBe(1);
    } finally {
      await old.stop();
      await next.stop();
    }
  });

  it('creates the row fresh at round 0 when the match has never existed', async () => {
    await ensureMatchRow(db, MATCH_ID, testConfig(20));
    const row = await db.query.matches.findFirst({ where: eq(matches.id, MATCH_ID) });
    expect(row).toMatchObject({ oversLimit: 20, round: 0, innings: 1, target: null });
  });
});
