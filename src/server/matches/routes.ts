import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, gt, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { balls, inningsSummaries, matches } from '../db/schema.js';
import type { WsHub } from '../ws/hub.js';
import { toBallMessage } from '../../shared/types.js';
import { computeOpenOver } from '../../shared/predictions.js';
import { computeRequiredRunRate, computeScorecard } from '../../shared/scorecard.js';

interface BallsQuery {
  since?: string;
}

export function registerMatchesRoutes(app: FastifyInstance, db: Db, hub: WsHub) {
  app.get('/api/matches', async () => {
    const rows = await db.select().from(matches);
    const withScoreAndOpenOver = await Promise.all(
      rows.map(async ({ roster: _roster, ...match }) => {
        const inningsBalls = await db
          .select({ seq: balls.seq, over: balls.over, isLegal: balls.isLegal, batterRuns: balls.batterRuns, extraRuns: balls.extraRuns, isWicket: balls.isWicket })
          .from(balls)
          .where(and(eq(balls.matchId, match.id), eq(balls.round, match.round), eq(balls.innings, match.innings)));

        const scorecard = computeScorecard(inningsBalls);
        const requiredRunRate = computeRequiredRunRate({
          innings: match.innings,
          oversLimit: match.oversLimit,
          target: match.target,
          scorecard,
        });

        // Lets the client load exactly this round's balls (since =
        // roundStartSeq - 1) instead of the whole match's history.
        const [roundStartRow] = await db
          .select({ roundStartSeq: sql<number | null>`min(${balls.seq})::int` })
          .from(balls)
          .where(and(eq(balls.matchId, match.id), eq(balls.round, match.round)));

        // The match's current max seq, regardless of round -- so the client
        // can always open the WS with since=lastSeq (even before this
        // round's first ball exists), closing the gap between this
        // response and the WS actually connecting.
        const [lastSeqRow] = await db
          .select({ lastSeq: sql<number>`coalesce(max(${balls.seq}), 0)::int` })
          .from(balls)
          .where(eq(balls.matchId, match.id));

        return {
          ...match,
          roundStartSeq: roundStartRow?.roundStartSeq ?? null,
          lastSeq: lastSeqRow?.lastSeq ?? 0,
          openOver: computeOpenOver(match, inningsBalls),
          score: {
            runs: scorecard.runs,
            wickets: scorecard.wickets,
            overs: scorecard.oversDisplay,
            runRate: scorecard.runRate,
            target: match.target,
            requiredRunRate,
          },
        };
      }),
    );
    return { matches: withScoreAndOpenOver };
  });

  app.get<{ Params: { id: string }; Querystring: BallsQuery }>(
    '/api/matches/:id/balls',
    async (request, reply) => {
      const { id } = request.params;
      const match = await db.query.matches.findFirst({ where: eq(matches.id, id) });
      if (!match) {
        return reply.code(404).send({ error: 'Match not found' });
      }

      hub.notePoll(id);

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

  /** The last innings to finish, for screens that open or reconnect after it was sent. */
  app.get<{ Params: { id: string } }>('/api/matches/:id/summary', async (request, reply) => {
    const { id } = request.params;
    const [row] = await db.select({ summary: inningsSummaries.summary }).from(inningsSummaries).where(eq(inningsSummaries.matchId, id)).orderBy(desc(inningsSummaries.seq)).limit(1);
    if (!row && !(await db.query.matches.findFirst({ where: eq(matches.id, id) }))) return reply.code(404).send({ error: 'Match not found' });
    return { summary: row?.summary ?? null };
  });
}
