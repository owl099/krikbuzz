import { describe, expect, it, beforeAll, afterAll, beforeEach } from 'vitest';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { bowlNextBall, ensureMatchRow, MatchNotFoundError } from '../src/server/simulator/bowl.js';
import { WsHub } from '../src/server/ws/hub.js';
import { balls } from '../src/server/db/schema.js';
import { toBallMessage, type BallRow } from '../src/server/matches/types.js';
import { getTestDb, truncateAll } from './setup/db.js';
import { FakeSocket } from './fixtures/fake-socket.js';
import { testConfig } from './fixtures/roster.js';

const MATCH_ID = 'bowl-concurrency-match';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('bowlNextBall: the periodic timer and a manual simulate call racing', () => {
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
  });

  it('produces no duplicate or skipped seq when two calls race, and delivers both balls in order', async () => {
    const config = testConfig(20);
    await ensureMatchRow(db, MATCH_ID, config);

    const socket = new FakeSocket();
    await hub.handleConnection(socket as any, MATCH_ID, 0);

    // The periodic timer and an admin's manual /simulate call both bowl at
    // the same instant -- same shared path, same DB, no coordination beyond
    // the matches row lock inside bowlNextBall itself.
    await Promise.all([
      bowlNextBall({ db, hub, matchId: MATCH_ID, config }),
      bowlNextBall({ db, hub, matchId: MATCH_ID, config }),
    ]);
    await flush();

    const rows = await db
      .select()
      .from(balls)
      .where(eq(balls.matchId, MATCH_ID))
      .orderBy(asc(balls.seq));

    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.seq)).toEqual([1, 2]); // consecutive, no duplicate, no gap
    expect(socket.receivedSeqs()).toEqual([1, 2]); // delivered in order despite the race
  });

  it('keeps producing consecutive seq across many concurrent callers', async () => {
    const config = testConfig(20);
    await ensureMatchRow(db, MATCH_ID, config);

    await Promise.all(
      Array.from({ length: 8 }, () => bowlNextBall({ db, hub, matchId: MATCH_ID, config })),
    );

    const rows = await db
      .select()
      .from(balls)
      .where(eq(balls.matchId, MATCH_ID))
      .orderBy(asc(balls.seq));

    expect(rows).toHaveLength(8);
    expect(rows.map((r) => r.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('rejects an unknown match with MatchNotFoundError', async () => {
    const config = testConfig(20);
    await expect(
      bowlNextBall({ db, hub, matchId: 'does-not-exist', config }),
    ).rejects.toBeInstanceOf(MatchNotFoundError);
  });
});
