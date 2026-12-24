import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { and, asc, eq, gt } from 'drizzle-orm';
import { bowlNextBall, ensureMatchRow } from '../src/server/simulator/bowl.js';
import { WsHub } from '../src/server/ws/hub.js';
import { balls, ballsArchive, matches } from '../src/server/db/schema.js';
import { getTestDb, truncateAll } from './setup/db.js';
import { testConfig } from './fixtures/roster.js';

const MATCH_ID = 'archive-match';
const TARGET_ROUND = 7; // enough to push well past the 5-round retention window

describe('archiving old rounds out of balls', () => {
  const { db, close } = getTestDb();
  let hub: WsHub;
  let currentRound = 0;

  beforeAll(async () => {
    await truncateAll(db);
    hub = new WsHub(async () => []);

    const config = testConfig(1); // 1-over innings -> rounds complete fast
    await ensureMatchRow(db, MATCH_ID, config);

    for (let i = 0; i < 2000 && currentRound < TARGET_ROUND; i++) {
      await bowlNextBall({ db, hub, matchId: MATCH_ID, config });
      const row = await db.query.matches.findFirst({ where: eq(matches.id, MATCH_ID) });
      currentRound = row!.round;
    }
    // One more ball so the new current round actually has a row in `balls`
    // (right after a round transition it has none yet).
    await bowlNextBall({ db, hub, matchId: MATCH_ID, config });
    expect(currentRound).toBeGreaterThanOrEqual(TARGET_ROUND);
  }, 30000);

  afterAll(async () => {
    await close();
  });

  it('keeps the current round in balls, never archived', async () => {
    const liveCurrentRound = await db
      .select()
      .from(balls)
      .where(eq(balls.matchId, MATCH_ID));
    const archivedCurrentRound = await db
      .select()
      .from(ballsArchive)
      .where(eq(ballsArchive.matchId, MATCH_ID));

    expect(liveCurrentRound.some((b) => b.round === currentRound)).toBe(true);
    expect(archivedCurrentRound.some((b) => b.round === currentRound)).toBe(false);
  });

  it('keeps only the latest 5 rounds live, and moves everything older to balls_archive', async () => {
    const liveRows = await db.select().from(balls).where(eq(balls.matchId, MATCH_ID));
    const archivedRows = await db.select().from(ballsArchive).where(eq(ballsArchive.matchId, MATCH_ID));

    const liveRounds = new Set(liveRows.map((b) => b.round));
    const archivedRounds = new Set(archivedRows.map((b) => b.round));

    for (const round of liveRounds) {
      expect(round).toBeGreaterThan(currentRound - 5);
    }
    for (const round of archivedRounds) {
      expect(round).toBeLessThanOrEqual(currentRound - 5);
    }
    // the two sets never overlap
    for (const round of liveRounds) {
      expect(archivedRounds.has(round)).toBe(false);
    }
  });

  it('seq keeps increasing with no gaps or duplicates across live + archived balls combined', async () => {
    const liveRows = await db.select().from(balls).where(eq(balls.matchId, MATCH_ID));
    const archivedRows = await db.select().from(ballsArchive).where(eq(ballsArchive.matchId, MATCH_ID));

    const allSeqs = [...liveRows, ...archivedRows].map((b) => b.seq).sort((a, b) => a - b);
    expect(new Set(allSeqs).size).toBe(allSeqs.length); // no duplicates, archive vs live or otherwise
    for (let i = 1; i < allSeqs.length; i++) {
      expect(allSeqs[i]).toBe(allSeqs[i - 1]! + 1); // no gaps
    }
  });

  it('a replay since older than anything kept in balls just starts from the oldest live ball', async () => {
    const liveRows = await db
      .select()
      .from(balls)
      .where(eq(balls.matchId, MATCH_ID))
      .orderBy(asc(balls.seq));
    const oldestLiveSeq = liveRows[0]!.seq;

    // since=0 is far older than anything still in `balls` (the archive
    // holds everything before it) -- the exact query production replay
    // (fetchSince) uses.
    const replayed = await db
      .select()
      .from(balls)
      .where(and(eq(balls.matchId, MATCH_ID), gt(balls.seq, 0)))
      .orderBy(asc(balls.seq));

    expect(replayed[0]!.seq).toBe(oldestLiveSeq);
    expect(replayed.map((b) => b.seq)).toEqual(liveRows.map((b) => b.seq));
  });
});
