import type { FastifyInstance } from 'fastify';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import type { WsHub } from '../ws/hub.js';
import { balls, matches, predictions } from '../db/schema.js';
import { computeOpenOver, isBucket, type Bucket } from './predictions.js';
import { getLeaderboard } from './leaderboard.js';
import { bowlNextBall, MatchNotFoundError } from '../simulator/bowl.js';
import type { MatchConfig } from '../simulator/reducer.js';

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
  opts: { db: Db; hub: WsHub; matchConfigs: Map<string, MatchConfig> },
) {
  const { db, hub, matchConfigs } = opts;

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

  app.get<{ Params: { id: string } }>('/api/matches/:id/leaderboard', async (request, reply) => {
    const { id } = request.params;
    const match = await db.query.matches.findFirst({ where: eq(matches.id, id) });
    if (!match) return reply.code(404).send({ error: 'Match not found' });

    const entries = await getLeaderboard(db, id);
    return { entries };
  });

  app.post<{ Params: { id: string } }>(
    '/api/matches/:id/simulate',
    { preHandler: app.requireAdmin },
    async (request, reply) => {
      const { id } = request.params;
      const config = matchConfigs.get(id);
      if (!config) return reply.code(404).send({ error: 'Match not found' });

      try {
        await bowlNextBall({ db, hub, matchId: id, config });
      } catch (err) {
        if (err instanceof MatchNotFoundError) return reply.code(404).send({ error: 'Match not found' });
        throw err;
      }

      return reply.code(202).send({ ok: true });
    },
  );
}
