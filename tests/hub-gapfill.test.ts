import { describe, expect, it, beforeAll, afterAll, beforeEach } from 'vitest';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { WsHub } from '../src/server/ws/hub.js';
import { balls, matches } from '../src/server/db/schema.js';
import { toBallMessage, type BallRow } from '../src/server/matches/types.js';
import { getTestDb, truncateAll } from './setup/db.js';
import { FakeSocket } from './fixtures/fake-socket.js';

const MATCH_ID = 'gapfill-match';

// The gap-fill path does a real DB round-trip, so waiting for the actual
// delivered count (rather than a fixed number of ticks) is what makes this
// reliable regardless of system load.
async function waitUntil(condition: () => boolean, timeoutMs = 3000, intervalMs = 10): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('waitUntil timed out');
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

function ballValues(seq: number) {
  return {
    matchId: MATCH_ID,
    round: 0,
    seq,
    innings: 1,
    over: 0,
    ballInOver: seq,
    isLegal: true,
    extraType: null,
    batterRuns: 1,
    extraRuns: 0,
    isWicket: false,
    wicketType: null,
    dismissedPlayer: null,
    batsman: 'A1',
    bowler: 'B1',
    nonStriker: 'A2',
  };
}

describe('WsHub backfills a ball saved by another process', () => {
  const { db, close } = getTestDb();
  let hub: WsHub;

  beforeAll(async () => {
    hub = new WsHub(
      async (matchId, since) => {
        const rows = await db
          .select()
          .from(balls)
          .where(and(eq(balls.matchId, matchId), gt(balls.seq, since)))
          .orderBy(asc(balls.seq));
        return rows.map((row) => toBallMessage(row as unknown as BallRow));
      },
      async (matchId) => {
        const [row] = await db
          .select({ maxSeq: sql<number>`coalesce(max(${balls.seq}), 0)::int` })
          .from(balls)
          .where(eq(balls.matchId, matchId));
        return row?.maxSeq ?? 0;
      },
    );
  });

  afterAll(async () => {
    await close();
  });

  beforeEach(async () => {
    await truncateAll(db);
    await db.insert(matches).values({ id: MATCH_ID, teamA: 'A', teamB: 'B', oversLimit: 20 });
  });

  it('delivers balls it was never told to broadcast, in order, once a later one arrives', async () => {
    const socket = new FakeSocket();
    await hub.handleConnection(socket as any, MATCH_ID, 0);

    // Another process saves balls 1 and 2 directly to the DB, without ever
    // calling this hub's broadcast() for them (e.g. a different instance,
    // or a dropped notification).
    await db.insert(balls).values(ballValues(1));
    await db.insert(balls).values(ballValues(2));
    const [ball3] = await db.insert(balls).values(ballValues(3)).returning();

    // Only ball 3's broadcast ever reaches this hub instance.
    hub.broadcast(MATCH_ID, toBallMessage(ball3 as unknown as BallRow));
    await waitUntil(() => socket.receivedSeqs().length >= 3);

    expect(socket.receivedSeqs()).toEqual([1, 2, 3]);
  });

  it('ignores a broadcast for a seq already delivered via back-fill (no duplicate)', async () => {
    const socket = new FakeSocket();
    await hub.handleConnection(socket as any, MATCH_ID, 0);

    await db.insert(balls).values(ballValues(1));
    await db.insert(balls).values(ballValues(2));
    const [ball3] = await db.insert(balls).values(ballValues(3)).returning();

    hub.broadcast(MATCH_ID, toBallMessage(ball3 as unknown as BallRow));
    await waitUntil(() => socket.receivedSeqs().length >= 3);
    // A later, redundant broadcast for the same ball (e.g. a retried
    // notification) must not be delivered twice.
    hub.broadcast(MATCH_ID, toBallMessage(ball3 as unknown as BallRow));
    await new Promise((resolve) => setTimeout(resolve, 100)); // give a wrongful duplicate a chance to land

    expect(socket.receivedSeqs()).toEqual([1, 2, 3]);
  });
});
