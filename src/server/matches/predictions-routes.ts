import type { FastifyInstance } from 'fastify';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import type { WsHub } from '../ws/hub.js';
import { balls, matches, predictions } from '../db/schema.js';
import { computeOpenOver, isBucket, type Bucket } from '../../shared/predictions.js';
import { getLeaderboard } from './leaderboard.js';
import { bowlNextBall, MatchNotFoundError, type OnBallSent } from '../simulator/bowl.js';
import type { MatchConfig } from '../../shared/reducer.js';

interface PredictionBody {
  innings?: unknown;
  over?: unknown;
  bucket?: unknown;
}

class LockedError extends Error {}

function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function isValidInnings(value: unknown): value is 1 | 2 {
  return value === 1 || value === 2;
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && (err as { code?: unknown }).code === '23505';
}

export function registerPredictionsRoutes(
  app: FastifyInstance,
  opts: { db: Db; hub: WsHub; matchConfigs: Map<string, MatchConfig>; onBallSent?: OnBallSent },
) {
  const { db, hub, matchConfigs, onBallSent } = opts;

  app.post<{ Params: { id: string }; Body: PredictionBody }>(
    '/api/matches/:id/predictions',
    { preHandler: app.authenticate },
    async (request, reply) => {
      const { id } = request.params;
      const { innings, over, bucket } = request.body ?? {};

      if (!isValidInnings(innings) || !isPositiveInt(over) || !isBucket(bucket)) {
        return reply.code(400).send({ error: 'innings must be 1 or 2, over a positive integer, bucket one of 0-5/6-10/11+' });
      }

      const userId = request.user.sub;

      try {
        const created = await db.transaction(async (tx) => {
          // FOR SHARE: many concurrent predictions can all read this row at
          // once, but a ball being bowled (FOR UPDATE) must fully commit
          // before or after this read, never straddle it.
          const [matchRow] = await tx.select().from(matches).where(eq(matches.id, id)).for('share');
          if (!matchRow) throw new MatchNotFoundError(id);

          const inningsBalls = await tx
            .select({ over: balls.over, isLegal: balls.isLegal })
            .from(balls)
            .where(
              and(eq(balls.matchId, id), eq(balls.round, matchRow.round), eq(balls.innings, matchRow.innings)),
            );

          const open = computeOpenOver(matchRow, inningsBalls);
          if (!open || open.innings !== innings || open.over !== over) {
            throw new LockedError();
          }

          const [row] = await tx
            .insert(predictions)
            .values({ matchId: id, round: open.round, userId, innings, over, bucket })
            .returning();
          return row!;
        });

        return reply.code(201).send({
          id: created.id,
          matchId: created.matchId,
          round: created.round,
          innings: created.innings,
          over: created.over,
          bucket: created.bucket as Bucket,
        });
      } catch (err) {
        if (err instanceof MatchNotFoundError) return reply.code(404).send({ error: 'Match not found' });
        if (err instanceof LockedError) return reply.code(409).send({ error: 'That over is locked' });
        if (isUniqueViolation(err)) return reply.code(409).send({ error: 'Already predicted this over' });
        throw err;
      }
    },
  );

  // Optionally authenticated: guests get the ranked list with no "me";
  // a valid token adds this fan's own rank/points even when they're
  // outside the returned slice.
  app.get<{ Params: { id: string } }>(
    '/api/matches/:id/leaderboard',
    { preHandler: app.tryAuthenticate },
    async (request, reply) => {
      const { id } = request.params;
      const match = await db.query.matches.findFirst({ where: eq(matches.id, id) });
      if (!match) return reply.code(404).send({ error: 'Match not found' });

      const result = await getLeaderboard(db, id, { meUserId: request.user?.sub });
      return result;
    },
  );

  // Previous, current AND next round: the final-over-rush lets a fan
  // predict ahead into the next round before matches.round has actually
  // flipped over to it (computeOpenOver returns round+1 for that pick, so
  // it's inserted under round+1 while the match row still says the old
  // round) -- without including next round here too, that pick would
  // briefly vanish from "mine" until the round actually rolls over.
  // Previous round covers the mirror case right after it does: the last
  // scored pick a fan wants to see can be the just-finished round's.
  app.get<{ Params: { id: string } }>(
    '/api/matches/:id/predictions/mine',
    { preHandler: app.authenticate },
    async (request, reply) => {
      const { id } = request.params;
      const match = await db.query.matches.findFirst({ where: eq(matches.id, id) });
      if (!match) return reply.code(404).send({ error: 'Match not found' });

      const rows = await db
        .select({
          round: predictions.round,
          innings: predictions.innings,
          over: predictions.over,
          bucket: predictions.bucket,
          points: predictions.points,
          // Runs so far (or final) for this pick's own over, straight from
          // the balls bowled for it -- null if none have been bowled yet.
          // balls.over is 0-indexed, predictions.over is 1-indexed.
          // Table names are spelled out: Drizzle drops them from column
          // references in a single-table select, which would silently
          // compare balls.over with itself here.
          actualRuns: sql<number | null>`(
            select sum(b.batter_runs + b.extra_runs)::int
            from ${balls} b
            where b.match_id = predictions.match_id
              and b.round = predictions.round
              and b.innings = predictions.innings
              and b.over = predictions.over - 1
          )`,
        })
        .from(predictions)
        .where(
          and(
            eq(predictions.matchId, id),
            eq(predictions.userId, request.user.sub),
            inArray(predictions.round, [match.round - 1, match.round, match.round + 1]),
          ),
        );

      return { picks: rows.map((row) => ({ ...row, bucket: row.bucket as Bucket })) };
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/matches/:id/simulate',
    { preHandler: app.requireAdmin },
    async (request, reply) => {
      const { id } = request.params;
      const config = matchConfigs.get(id);
      if (!config) return reply.code(404).send({ error: 'Match not found' });

      try {
        await bowlNextBall({ db, hub, matchId: id, config, onBallSent });
      } catch (err) {
        if (err instanceof MatchNotFoundError) return reply.code(404).send({ error: 'Match not found' });
        throw err;
      }

      return reply.code(202).send({ ok: true });
    },
  );
}
