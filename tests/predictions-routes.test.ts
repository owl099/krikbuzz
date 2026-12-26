import { describe, expect, it, beforeAll, afterAll, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { buildApp } from '../src/server/app.js';
import { WsHub } from '../src/server/ws/hub.js';
import { balls, matches, predictions, users } from '../src/server/db/schema.js';
import { toBallMessage, type BallRow } from '../src/shared/types.js';
import { hashPassword } from '../src/server/auth/password.js';
import { ensureMatchRow, bowlNextBall } from '../src/server/simulator/bowl.js';
import { JAIPUR, KOCHI } from '../src/shared/roster.js';
import { bucketFor, pointsFor, type Bucket } from '../src/shared/predictions.js';
import { getTestDb, truncateAll } from './setup/db.js';
import { testConfig } from './fixtures/roster.js';
import type { MatchConfig } from '../src/shared/reducer.js';

const PRED_MATCH = 'pred-match';
const SCORE_MATCH = 'scoring-match';
const UNKNOWN_MATCH = 'no-such-match';

describe('predictions, leaderboard and simulate routes', () => {
  const { db, close } = getTestDb();
  let app: FastifyInstance;
  let hub: WsHub;
  let config: MatchConfig;
  let scoringConfig: MatchConfig;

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

    config = testConfig(20);
    scoringConfig = { oversLimit: 20, teamA: JAIPUR, teamB: KOCHI }; // 11-a-side: wickets won't end the innings within a handful of balls

    const matchConfigs = new Map([
      [PRED_MATCH, config],
      [SCORE_MATCH, scoringConfig],
    ]);

    app = await buildApp({ db, hub, jwtSecret: 'test-secret', matchConfigs });
  });

  afterAll(async () => {
    await app.close();
    await close();
  });

  beforeEach(async () => {
    await truncateAll(db);
    await ensureMatchRow(db, PRED_MATCH, config);
  });

  async function signupFan(email: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: { email, password: 'hunter22', name: email },
    });
    return res.json().token as string;
  }

  async function makeAdminToken() {
    const passwordHash = await hashPassword('admin-pass');
    const [admin] = await db
      .insert(users)
      .values({ email: 'admin@pred.test', passwordHash, name: 'Admin', role: 'admin' })
      .returning();
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: admin!.email, password: 'admin-pass' },
    });
    return res.json().token as string;
  }

  describe('POST /api/matches/:id/predictions', () => {
    it('401s with no token', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/api/matches/${PRED_MATCH}/predictions`,
        payload: { innings: 1, over: 1, bucket: '0-5' },
      });
      expect(res.statusCode).toBe(401);
    });

    it('400s on a malformed body', async () => {
      const token = await signupFan('bad-input@test.com');
      const cases = [
        { innings: 3, over: 1, bucket: '0-5' },
        { innings: 1, over: 0, bucket: '0-5' },
        { innings: 1, over: 1.5, bucket: '0-5' },
        { innings: 1, over: 1, bucket: 'nope' },
        {},
      ];
      for (const payload of cases) {
        const res = await app.inject({
          method: 'POST',
          url: `/api/matches/${PRED_MATCH}/predictions`,
          headers: { authorization: `Bearer ${token}` },
          payload,
        });
        expect(res.statusCode).toBe(400);
      }
    });

    it('404s for an unknown match', async () => {
      const token = await signupFan('unknown-match@test.com');
      const res = await app.inject({
        method: 'POST',
        url: `/api/matches/${UNKNOWN_MATCH}/predictions`,
        headers: { authorization: `Bearer ${token}` },
        payload: { innings: 1, over: 1, bucket: '0-5' },
      });
      expect(res.statusCode).toBe(404);
    });

    it('accepts a pick for the open over, before any ball has been bowled', async () => {
      const token = await signupFan('first-pick@test.com');
      const res = await app.inject({
        method: 'POST',
        url: `/api/matches/${PRED_MATCH}/predictions`,
        headers: { authorization: `Bearer ${token}` },
        payload: { innings: 1, over: 1, bucket: '6-10' },
      });
      expect(res.statusCode).toBe(201);
      const body = res.json();
      expect(body).toMatchObject({ matchId: PRED_MATCH, round: 0, innings: 1, over: 1, bucket: '6-10' });
    });

    it('409s for an over that is not the currently open one', async () => {
      const token = await signupFan('locked-over@test.com');
      const res = await app.inject({
        method: 'POST',
        url: `/api/matches/${PRED_MATCH}/predictions`,
        headers: { authorization: `Bearer ${token}` },
        payload: { innings: 1, over: 2, bucket: '0-5' }, // only over 1 is open before the first ball
      });
      expect(res.statusCode).toBe(409);
    });

    it('two predictions for the same fan and over at the same moment: exactly one 201, one 409', async () => {
      const token = await signupFan('racer@test.com');
      const payload = { innings: 1, over: 1, bucket: '0-5' };

      const [first, second] = await Promise.all([
        app.inject({
          method: 'POST',
          url: `/api/matches/${PRED_MATCH}/predictions`,
          headers: { authorization: `Bearer ${token}` },
          payload,
        }),
        app.inject({
          method: 'POST',
          url: `/api/matches/${PRED_MATCH}/predictions`,
          headers: { authorization: `Bearer ${token}` },
          payload,
        }),
      ]);

      const codes = [first.statusCode, second.statusCode].sort();
      expect(codes).toEqual([201, 409]);
    });

    it('a prediction racing the first ball of its own over resolves consistently, never both "open"', async () => {
      let releaseGate!: () => void;
      const gate = new Promise<void>((resolve) => {
        releaseGate = resolve;
      });

      const token = await signupFan('race-the-ball@test.com');

      const bowlPromise = bowlNextBall({
        db,
        hub,
        matchId: PRED_MATCH,
        config,
        onLocked: () => gate,
      });

      // Give bowlNextBall time to acquire the row lock and start waiting on the gate.
      await new Promise((resolve) => setTimeout(resolve, 50));

      const predictionPromise = app.inject({
        method: 'POST',
        url: `/api/matches/${PRED_MATCH}/predictions`,
        headers: { authorization: `Bearer ${token}` },
        payload: { innings: 1, over: 1, bucket: '0-5' }, // the over about to be locked by the ball in flight
      });

      releaseGate();
      await bowlPromise;
      const predictionRes = await predictionPromise;

      // The ball committed first (it held the row lock first); the
      // prediction's FOR SHARE read only proceeds after, sees over 1 already
      // locked, and over 2 open instead -- so it must be rejected.
      expect(predictionRes.statusCode).toBe(409);

      const rows = await db.select().from(balls).where(eq(balls.matchId, PRED_MATCH));
      expect(rows).toHaveLength(1); // the ball still went in, unaffected by the race
    });
  });

  describe('GET /api/matches/:id/leaderboard', () => {
    it('404s for an unknown match', async () => {
      const res = await app.inject({ method: 'GET', url: `/api/matches/${UNKNOWN_MATCH}/leaderboard` });
      expect(res.statusCode).toBe(404);
    });

    it('ranks by points, ties share a rank, and 0-point fans are included', async () => {
      const passwordHash = await hashPassword('x');
      const [alice] = await db.insert(users).values({ email: 'alice@lb.test', passwordHash, name: 'Alice' }).returning();
      const [bob] = await db.insert(users).values({ email: 'bob@lb.test', passwordHash, name: 'Bob' }).returning();
      const [carol] = await db.insert(users).values({ email: 'carol@lb.test', passwordHash, name: 'Carol' }).returning();

      // Alice and Bob tie at 10; Carol predicted but hasn't scored (points NULL) -> should show as 0, not be dropped.
      await db.insert(predictions).values({ matchId: PRED_MATCH, round: 0, userId: alice!.id, innings: 1, over: 1, bucket: '0-5', points: 10, scoredAt: new Date() });
      await db.insert(predictions).values({ matchId: PRED_MATCH, round: 0, userId: bob!.id, innings: 1, over: 1, bucket: '6-10', points: 10, scoredAt: new Date() });
      await db.insert(predictions).values({ matchId: PRED_MATCH, round: 0, userId: carol!.id, innings: 1, over: 2, bucket: '11+', points: null, scoredAt: null });

      const res = await app.inject({ method: 'GET', url: `/api/matches/${PRED_MATCH}/leaderboard` });
      expect(res.statusCode).toBe(200);
      const { entries } = res.json();

      const byName: Record<string, any> = Object.fromEntries(entries.map((e: any) => [e.name, e]));
      expect(byName.Alice).toMatchObject({ rank: 1, points: 10, userId: alice!.id });
      expect(byName.Bob).toMatchObject({ rank: 1, points: 10, userId: bob!.id }); // tie shares rank 1
      expect(byName.Carol).toMatchObject({ rank: 3, points: 0, userId: carol!.id }); // included at 0, not dropped
      expect(entries.every((e: any) => !('email' in e))).toBe(true);
    });

    it('has no "me" with no token', async () => {
      const res = await app.inject({ method: 'GET', url: `/api/matches/${PRED_MATCH}/leaderboard` });
      expect(res.json().me).toBeNull();
    });

    it('includes "me" with a valid token, even sent by a fan with no prediction yet', async () => {
      const token = await signupFan('me-no-pick@test.com');
      const res = await app.inject({
        method: 'GET',
        url: `/api/matches/${PRED_MATCH}/leaderboard`,
        headers: { authorization: `Bearer ${token}` },
      });
      expect(res.json().me).toBeNull(); // no prediction this round -> not ranked yet
    });

    it('"me" reports this fan\'s own rank/points, computed by the same SQL rank() as everyone else', async () => {
      const passwordHash = await hashPassword('x');
      const [dave] = await db.insert(users).values({ email: 'dave@lb.test', passwordHash, name: 'Dave' }).returning();
      await db.insert(predictions).values({ matchId: PRED_MATCH, round: 0, userId: dave!.id, innings: 1, over: 1, bucket: '0-5', points: 10, scoredAt: new Date() });

      const loginRes = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: dave!.email, password: 'x' } });
      const token = loginRes.json().token as string;

      const res = await app.inject({
        method: 'GET',
        url: `/api/matches/${PRED_MATCH}/leaderboard`,
        headers: { authorization: `Bearer ${token}` },
      });
      expect(res.json().me).toMatchObject({ rank: 1, points: 10, userId: dave!.id });
    });
  });

  describe('GET /api/matches/:id/leaderboard with more than 100 fans', () => {
    it('returns only the top 100, plus "me" for a signed-in fan ranked 101st', async () => {
      const token = await signupFan('last-of-101@test.com');
      const [me] = await db.select().from(users).where(eq(users.email, 'last-of-101@test.com'));
      const others = await db
        .insert(users)
        .values(Array.from({ length: 100 }, (_, i) => ({ email: `fan${i}@lb.test`, passwordHash: 'x', name: `Fan ${i}` })))
        .returning();
      await db.insert(predictions).values([
        ...others.map((u) => ({ matchId: PRED_MATCH, round: 0, userId: u.id, innings: 1, over: 1, bucket: '0-5', points: 10, scoredAt: new Date() })),
        { matchId: PRED_MATCH, round: 0, userId: me!.id, innings: 1, over: 1, bucket: '11+', points: 3, scoredAt: new Date() },
      ]);

      const url = `/api/matches/${PRED_MATCH}/leaderboard`;
      const signedIn = (await app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${token}` } })).json();
      expect(signedIn.entries).toHaveLength(100);
      expect(signedIn.entries.some((e: any) => e.userId === me!.id)).toBe(false);
      expect(signedIn.me).toMatchObject({ rank: 101, points: 3, userId: me!.id });

      const guest = (await app.inject({ method: 'GET', url })).json();
      expect(guest.entries).toHaveLength(100);
      expect(guest.me).toBeNull();
    });
  });

  describe('getLeaderboard: a fan ranked outside the returned slice', () => {
    it('still reports their real rank/points via "me", independent of the limit', async () => {
      const passwordHash = await hashPassword('x');
      const [first] = await db.insert(users).values({ email: 'first@lb.test', passwordHash, name: 'First' }).returning();
      const [second] = await db.insert(users).values({ email: 'second@lb.test', passwordHash, name: 'Second' }).returning();
      const [last] = await db.insert(users).values({ email: 'last@lb.test', passwordHash, name: 'Last' }).returning();
      await db.insert(predictions).values({ matchId: PRED_MATCH, round: 0, userId: first!.id, innings: 1, over: 1, bucket: '0-5', points: 10, scoredAt: new Date() });
      await db.insert(predictions).values({ matchId: PRED_MATCH, round: 0, userId: second!.id, innings: 1, over: 2, bucket: '0-5', points: 7, scoredAt: new Date() });
      await db.insert(predictions).values({ matchId: PRED_MATCH, round: 0, userId: last!.id, innings: 1, over: 3, bucket: '0-5', points: 3, scoredAt: new Date() });

      const { getLeaderboard } = await import('../src/server/matches/leaderboard.js');
      const result = await getLeaderboard(db, PRED_MATCH, { limit: 2, meUserId: last!.id });

      expect(result.entries).toHaveLength(2); // bounded by limit
      expect(result.entries.map((e) => e.userId)).toEqual([first!.id, second!.id]); // last isn't in the slice
      expect(result.me).toEqual({ rank: 3, userId: last!.id, name: 'Last', points: 3 }); // but "me" still finds them
    });
  });

  describe('POST /api/matches/:id/simulate', () => {
    it('401s with no token', async () => {
      const res = await app.inject({ method: 'POST', url: `/api/matches/${PRED_MATCH}/simulate` });
      expect(res.statusCode).toBe(401);
    });

    it('403s for a fan', async () => {
      const token = await signupFan('fan-simulate@test.com');
      const res = await app.inject({
        method: 'POST',
        url: `/api/matches/${PRED_MATCH}/simulate`,
        headers: { authorization: `Bearer ${token}` },
      });
      expect(res.statusCode).toBe(403);
    });

    it('404s for an unknown match, even as admin', async () => {
      const adminToken = await makeAdminToken();
      const res = await app.inject({
        method: 'POST',
        url: `/api/matches/${UNKNOWN_MATCH}/simulate`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(res.statusCode).toBe(404);
    });

    it('bowls one ball as admin', async () => {
      const adminToken = await makeAdminToken();
      const res = await app.inject({
        method: 'POST',
        url: `/api/matches/${PRED_MATCH}/simulate`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(res.statusCode).toBe(202);

      const rows = await db.select().from(balls).where(eq(balls.matchId, PRED_MATCH));
      expect(rows).toHaveLength(1);
    });
  });

  describe('scoring: end to end through bowlNextBall, and only once even across repeated calls ("restarts")', () => {
    it('scores a real over exactly once, matching the actual runs bowled', async () => {
      await ensureMatchRow(db, SCORE_MATCH, scoringConfig);
      const token = await signupFan('scorer@test.com');
      const pickedBucket: Bucket = '6-10';

      const predictRes = await app.inject({
        method: 'POST',
        url: `/api/matches/${SCORE_MATCH}/predictions`,
        headers: { authorization: `Bearer ${token}` },
        payload: { innings: 1, over: 1, bucket: pickedBucket },
      });
      expect(predictRes.statusCode).toBe(201);
      const predictionId = predictRes.json().id as string;

      let scoredAt: Date | null = null;
      for (let i = 0; i < 30 && !scoredAt; i++) {
        await bowlNextBall({ db, hub, matchId: SCORE_MATCH, config: scoringConfig });
        const row = await db.query.predictions.findFirst({ where: eq(predictions.id, predictionId) });
        scoredAt = row?.scoredAt ?? null;
      }
      expect(scoredAt).not.toBeNull();

      const overBalls = await db
        .select()
        .from(balls)
        .where(and(eq(balls.matchId, SCORE_MATCH), eq(balls.round, 0), eq(balls.innings, 1), eq(balls.over, 0)));
      const actualRuns = overBalls.reduce((sum, b) => sum + b.batterRuns + b.extraRuns, 0);
      const actualBucket = bucketFor(actualRuns);
      const expectedPoints = pointsFor(pickedBucket, actualBucket);

      const scoredRow = await db.query.predictions.findFirst({ where: eq(predictions.id, predictionId) });
      expect(scoredRow?.points).toBe(expectedPoints);

      const firstScoredAt = scoredRow!.scoredAt!.getTime();

      // Keep bowling (standing in for further ticks after a "restart" that
      // re-derives everything from the DB) -- the already-scored over must
      // never be re-scored or have its points change.
      for (let i = 0; i < 10; i++) {
        await bowlNextBall({ db, hub, matchId: SCORE_MATCH, config: scoringConfig });
      }

      const finalRow = await db.query.predictions.findFirst({ where: eq(predictions.id, predictionId) });
      expect(finalRow?.points).toBe(expectedPoints);
      expect(finalRow?.scoredAt?.getTime()).toBe(firstScoredAt);
    });
  });

  describe('GET /api/matches openOver and score fields', () => {
    it('reports over 1 of innings 1 open and a zeroed score before any ball', async () => {
      const res = await app.inject({ method: 'GET', url: '/api/matches' });
      expect(res.statusCode).toBe(200);
      const { matches: rows } = res.json();
      const predMatch = rows.find((m: any) => m.id === PRED_MATCH);
      expect(predMatch.openOver).toEqual({ round: 0, innings: 1, over: 1, ballsToLock: 0 });
      expect(predMatch.score).toEqual({
        runs: 0,
        wickets: 0,
        overs: '0.0',
        runRate: 0,
        target: null,
        requiredRunRate: null,
      });
    });

    it('reflects real runs/wickets/overs after balls are bowled', async () => {
      await ensureMatchRow(db, SCORE_MATCH, scoringConfig);
      for (let i = 0; i < 3; i++) {
        await bowlNextBall({ db, hub, matchId: SCORE_MATCH, config: scoringConfig });
      }

      const res = await app.inject({ method: 'GET', url: '/api/matches' });
      const { matches: rows } = res.json();
      const scoreMatch = rows.find((m: any) => m.id === SCORE_MATCH);

      const liveBalls = await db
        .select()
        .from(balls)
        .where(and(eq(balls.matchId, SCORE_MATCH), eq(balls.round, 0), eq(balls.innings, 1)));
      const expectedRuns = liveBalls.reduce((sum, b) => sum + b.batterRuns + b.extraRuns, 0);

      expect(scoreMatch.score.runs).toBe(expectedRuns);
      expect(scoreMatch.score.target).toBeNull(); // innings 1, no target yet
      expect(scoreMatch.score.requiredRunRate).toBeNull(); // not innings 2
    });

    it('reports roundStartSeq (null before any ball, then the round\'s first seq) and lastSeq', async () => {
      const before = await app.inject({ method: 'GET', url: '/api/matches' });
      const predBefore = before.json().matches.find((m: any) => m.id === PRED_MATCH);
      expect(predBefore.roundStartSeq).toBeNull();
      expect(predBefore.lastSeq).toBe(0);

      for (let i = 0; i < 3; i++) {
        await bowlNextBall({ db, hub, matchId: PRED_MATCH, config });
      }

      const after = await app.inject({ method: 'GET', url: '/api/matches' });
      const predAfter = after.json().matches.find((m: any) => m.id === PRED_MATCH);
      const liveBalls = await db.select().from(balls).where(eq(balls.matchId, PRED_MATCH));
      const seqs = liveBalls.map((b) => b.seq);
      expect(predAfter.roundStartSeq).toBe(Math.min(...seqs));
      expect(predAfter.lastSeq).toBe(Math.max(...seqs));
    });

    it('an innings ending early (all out, well before the overs limit) opens innings 2 over 1 immediately -- same as the server\'s own transition, not just the pure function', async () => {
      // TEAM_A/TEAM_B (via `config`/testConfig) are 3-a-side, so 2 wickets
      // is all out. Inserted directly rather than via bowlNextBall so the
      // scenario is deterministic instead of waiting on random wickets.
      const wicketBall = (seq: number) => ({
        matchId: PRED_MATCH,
        round: 0,
        seq,
        innings: 1,
        over: 0,
        ballInOver: seq,
        isLegal: true,
        extraType: null,
        batterRuns: 0,
        extraRuns: 0,
        isWicket: true,
        wicketType: 'bowled',
        dismissedPlayer: 'A1',
        batsman: 'A1',
        bowler: 'A-bowl1',
        nonStriker: 'A2',
        commentary: null,
      });
      await db.insert(balls).values([wicketBall(1), wicketBall(2)]);
      // Mirrors what bowlNextBall's own transaction does atomically with
      // the ball that ends the innings: the match row flips immediately.
      await db.update(matches).set({ innings: 2, target: 1 }).where(eq(matches.id, PRED_MATCH));

      const res = await app.inject({ method: 'GET', url: '/api/matches' });
      const predMatch = res.json().matches.find((m: any) => m.id === PRED_MATCH);
      expect(predMatch.openOver).toEqual({ round: 0, innings: 2, over: 1, ballsToLock: 0 });

      const token = await signupFan('early-end@test.com');
      const predictRes = await app.inject({
        method: 'POST',
        url: `/api/matches/${PRED_MATCH}/predictions`,
        headers: { authorization: `Bearer ${token}` },
        payload: { innings: 2, over: 1, bucket: '0-5' },
      });
      expect(predictRes.statusCode).toBe(201); // innings 2 over 1 really is open, not locked
    });
  });

  describe('GET /api/matches/:id/predictions/mine', () => {
    it('401s with no token', async () => {
      const res = await app.inject({ method: 'GET', url: `/api/matches/${PRED_MATCH}/predictions/mine` });
      expect(res.statusCode).toBe(401);
    });

    it('404s for an unknown match', async () => {
      const token = await signupFan('mine-404@test.com');
      const res = await app.inject({
        method: 'GET',
        url: `/api/matches/${UNKNOWN_MATCH}/predictions/mine`,
        headers: { authorization: `Bearer ${token}` },
      });
      expect(res.statusCode).toBe(404);
    });

    it('is empty when the fan has no picks yet', async () => {
      const token = await signupFan('mine-empty@test.com');
      const res = await app.inject({
        method: 'GET',
        url: `/api/matches/${PRED_MATCH}/predictions/mine`,
        headers: { authorization: `Bearer ${token}` },
      });
      expect(res.json()).toEqual({ picks: [] });
    });

    it('returns a saved pick, and keeps showing it after the round rolls over (final-over-rush pick survives a refresh)', async () => {
      const token = await signupFan('mine-rush@test.com');

      // Set up the innings-2 final-over-rush state directly: over 19 of a
      // 20-over innings 2 has started, so the open over is already the
      // NEXT round's innings-1-over-1 -- while matches.round is still 0.
      await db.update(matches).set({ innings: 2, target: 50 }).where(eq(matches.id, PRED_MATCH));
      await db.insert(balls).values({
        matchId: PRED_MATCH, round: 0, seq: 1, innings: 2, over: 19, ballInOver: 1,
        isLegal: true, extraType: null, batterRuns: 1, extraRuns: 0, isWicket: false,
        wicketType: null, dismissedPlayer: null, batsman: 'B1', bowler: 'A-bowl1', nonStriker: 'B2', commentary: null,
      });

      const predictRes = await app.inject({
        method: 'POST',
        url: `/api/matches/${PRED_MATCH}/predictions`,
        headers: { authorization: `Bearer ${token}` },
        payload: { innings: 1, over: 1, bucket: '11+' }, // next round's over 1, opened early
      });
      expect(predictRes.statusCode).toBe(201);
      expect(predictRes.json().round).toBe(1); // stored under round+1, while matches.round is still 0

      const beforeRollover = await app.inject({
        method: 'GET',
        url: `/api/matches/${PRED_MATCH}/predictions/mine`,
        headers: { authorization: `Bearer ${token}` },
      });
      expect(beforeRollover.json().picks).toEqual([{ round: 1, innings: 1, over: 1, bucket: '11+', points: null, actualRuns: null }]);

      // The round actually rolls over now (mirrors the real transition).
      await db.update(matches).set({ round: 1, innings: 1, target: null }).where(eq(matches.id, PRED_MATCH));

      const afterRollover = await app.inject({
        method: 'GET',
        url: `/api/matches/${PRED_MATCH}/predictions/mine`,
        headers: { authorization: `Bearer ${token}` },
      });
      expect(afterRollover.json().picks).toEqual([{ round: 1, innings: 1, over: 1, bucket: '11+', points: null, actualRuns: null }]);
    });

    it('actualRuns is the runs of exactly that round, innings and over, extras included', async () => {
      const token = await signupFan('actual-runs@test.com');
      const [me] = await db.select().from(users).where(eq(users.email, 'actual-runs@test.com'));
      const ball = (seq: number, round: number, innings: number, over: number, batterRuns: number, extraRuns = 0) => ({
        matchId: PRED_MATCH, seq, round, innings, over, ballInOver: 1, isLegal: extraRuns === 0, extraType: extraRuns ? 'wide' : null,
        batterRuns, extraRuns, isWicket: false, batsman: 'A1', nonStriker: 'A2', bowler: 'B1',
      });
      await db.insert(balls).values([
        ball(1, 0, 1, 0, 6), // over 1
        ball(2, 0, 1, 1, 4), // over 2: 4 + a wide + 2 = 7
        ball(3, 0, 1, 1, 0, 1),
        ball(4, 0, 1, 1, 2),
        ball(5, 0, 2, 1, 3), // same over, other innings
        ball(6, 1, 1, 1, 1), // same over, other round
      ]);
      const pick = { matchId: PRED_MATCH, round: 0, userId: me!.id, innings: 1, bucket: '6-10' };
      await db.insert(predictions).values([{ ...pick, over: 2 }, { ...pick, over: 5 }]);

      const res = await app.inject({
        method: 'GET',
        url: `/api/matches/${PRED_MATCH}/predictions/mine`,
        headers: { authorization: `Bearer ${token}` },
      });
      const runs = Object.fromEntries(res.json().picks.map((p: any) => [p.over, p.actualRuns]));
      expect(runs).toEqual({ 2: 7, 5: null });
    });

    it('never shows another fan\'s picks', async () => {
      const tokenA = await signupFan('mine-a@test.com');
      const tokenB = await signupFan('mine-b@test.com');
      await app.inject({
        method: 'POST',
        url: `/api/matches/${PRED_MATCH}/predictions`,
        headers: { authorization: `Bearer ${tokenA}` },
        payload: { innings: 1, over: 1, bucket: '0-5' },
      });

      const res = await app.inject({
        method: 'GET',
        url: `/api/matches/${PRED_MATCH}/predictions/mine`,
        headers: { authorization: `Bearer ${tokenB}` },
      });
      expect(res.json()).toEqual({ picks: [] });
    });
  });
});
