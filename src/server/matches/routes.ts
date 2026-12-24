import type { FastifyInstance } from 'fastify';
import { and, asc, eq, gt } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { balls, matches } from '../db/schema.js';
import { toBallMessage } from './types.js';
import { computeOpenOver } from './predictions.js';

interface BallsQuery {
  since?: string;
}

export function registerMatchesRoutes(app: FastifyInstance, db: Db) {
  app.get('/api/matches', async () => {
    const rows = await db.select().from(matches);
    const withOpenOver = await Promise.all(
      rows.map(async (match) => {
        const inningsBalls = await db
          .select({ over: balls.over, isLegal: balls.isLegal })
          .from(balls)
          .where(and(eq(balls.matchId, match.id), eq(balls.round, match.round), eq(balls.innings, match.innings)));
        return { ...match, openOver: computeOpenOver(match, inningsBalls) };
      }),
    );
    return { matches: withOpenOver };
  });

  app.get<{ Params: { id: string }; Querystring: BallsQuery }>(
    '/api/matches/:id/balls',
    async (request, reply) => {
      const { id } = request.params;
      const match = await db.query.matches.findFirst({ where: eq(matches.id, id) });
      if (!match) {
        return reply.code(404).send({ error: 'Match not found' });
      }

      const parsedSince = request.query.since ? Number(request.query.since) : 0;
      const since = Number.isFinite(parsedSince) ? parsedSince : 0;
      const rows = await db
        .select()
        .from(balls)
        .where(and(eq(balls.matchId, id), gt(balls.seq, since)))
        .orderBy(asc(balls.seq));

      return { balls: rows.map(toBallMessage) };
    },
  );
}
