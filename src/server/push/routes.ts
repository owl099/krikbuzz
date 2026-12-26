import type { FastifyInstance } from 'fastify';
import { and, count, eq, lt, ne, or, sql } from 'drizzle-orm';
import type { SavedAlerts } from '../../shared/alerts.js';
import { createRateLimiter } from '../chat/rate-limit.js';
import type { Db } from '../db/client.js';
import { matches, pushSubscriptions } from '../db/schema.js';
import { readTarget } from './subscription.js';

export const MAX_DEVICES = 5;

type Request = { Params: { id: string }; Body: { subscription?: unknown; endpoint?: unknown; wickets?: unknown; sixes?: unknown } | null };

/** Without `publicKey` alerts are off: the page hides its button, and nothing can be saved. */
export function registerPushRoutes(app: FastifyInstance, { db, publicKey }: { db: Db; publicKey: string | null }) {
  const allow = createRateLimiter(20, 60_000);

  app.get('/api/push/key', async () => ({ publicKey }));

  async function currentRound(matchId: string): Promise<number | null> {
    const [row] = await db.select({ round: matches.round }).from(matches).where(eq(matches.id, matchId));
    return row?.round ?? null;
  }

  // Turns alerts on for this browser, or changes the choices.
  app.put<Request>('/api/matches/:id/alerts', { preHandler: app.authenticate }, async (request, reply) => {
    if (publicKey === null) return reply.code(503).send({ error: 'Alerts are not available' });
    const { subscription, wickets, sixes } = request.body ?? {};
    const target = readTarget(subscription);
    if (!target) return reply.code(400).send({ error: 'This browser’s alert service isn’t supported' });
    if (typeof wickets !== 'boolean' || typeof sixes !== 'boolean' || !(wickets || sixes)) return reply.code(400).send({ error: 'Choose wickets, sixes or both' });
    const matchId = request.params.id;
    const userId = request.user.sub;
    if (!allow(userId)) return reply.code(429).send({ error: 'Too many changes. Wait a minute.' });
    const round = await currentRound(matchId);
    if (round === null) return reply.code(404).send({ error: 'Match not found' });

    const saved = await db.transaction(async (tx) => {
      // One at a time for each fan, so two at once can't both take the last place.
      await tx.execute(sql`select pg_advisory_xact_lock(${PUSH_LOCK}, hashtext(${userId}))`);
      await tx.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.matchId, matchId), lt(pushSubscriptions.round, round)));
      const [others] = await tx.select({ n: count() }).from(pushSubscriptions).where(and(eq(pushSubscriptions.userId, userId), or(ne(pushSubscriptions.endpoint, target.endpoint), ne(pushSubscriptions.matchId, matchId))));
      if (others!.n >= MAX_DEVICES) return false;
      const row = { matchId, round, userId, ...target, wickets, sixes };
      // A browser has one address, so on a shared one the alerts belong to whoever turned them on last.
      await tx.insert(pushSubscriptions).values(row).onConflictDoUpdate({ target: [pushSubscriptions.matchId, pushSubscriptions.endpoint], set: row });
      return true;
    });
    if (!saved) return reply.code(409).send({ error: `Alerts are already on for ${MAX_DEVICES} of your devices. Turn one off first.` });
    return { round, wickets, sixes } satisfies SavedAlerts;
  });

  // POST, so the browser's private address stays out of web addresses and logs.
  app.post<Request>('/api/matches/:id/alerts/status', { preHandler: app.authenticate }, async (request) => {
    const { endpoint } = request.body ?? {};
    if (typeof endpoint !== 'string') return { alerts: null };
    const [alerts] = await db
      .select({ round: pushSubscriptions.round, wickets: pushSubscriptions.wickets, sixes: pushSubscriptions.sixes })
      .from(pushSubscriptions)
      .innerJoin(matches, and(eq(matches.id, pushSubscriptions.matchId), eq(matches.round, pushSubscriptions.round)))
      .where(and(eq(pushSubscriptions.matchId, request.params.id), eq(pushSubscriptions.userId, request.user.sub), eq(pushSubscriptions.endpoint, endpoint)));
    return { alerts: alerts ?? null } satisfies { alerts: SavedAlerts | null };
  });

  app.delete<Request>('/api/matches/:id/alerts', { preHandler: app.authenticate }, async (request, reply) => {
    const { endpoint } = request.body ?? {};
    if (typeof endpoint !== 'string') return reply.code(400).send({ error: 'endpoint is required' });
    const gone = await db
      .delete(pushSubscriptions)
      .where(and(eq(pushSubscriptions.matchId, request.params.id), eq(pushSubscriptions.userId, request.user.sub), eq(pushSubscriptions.endpoint, endpoint)))
      .returning({ id: pushSubscriptions.id });
    return { deleted: gone.length };
  });
}

/** Any number: it only keeps these locks apart from others. */
const PUSH_LOCK = 7_301;
