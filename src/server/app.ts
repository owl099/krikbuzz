import Fastify from 'fastify';
import type { Db } from './db/client.js';
import { authPlugin } from './auth/plugin.js';
import { registerAuthRoutes } from './auth/routes.js';
import { registerMatchesRoutes } from './matches/routes.js';
import { registerPredictionsRoutes } from './matches/predictions-routes.js';
import type { PickLookup } from './ask/ai.js';
import { registerAskRoutes } from './ask/routes.js';
import { registerChatRoutes } from './chat/routes.js';
import { createModerator, type Moderator } from './chat/moderation.js';
import { registerPushRoutes } from './push/routes.js';
import { registerWs } from './ws/plugin.js';
import { registerWebStatic } from './web-static.js';
import type { OnBallSent } from './simulator/bowl.js';
import type { WsHub } from './ws/hub.js';
import type { MatchConfig } from '../shared/reducer.js';

/**
 * Best-effort deployment region, for `GET /api/health` and `live-check`.
 * `RAILWAY_REPLICA_REGION` is the region this app's own replica runs in;
 * there's no equivalent var for the database's region visible to this
 * process, so its connection host is reported instead -- Railway
 * provisions a project's database in the same region as the app by
 * default unless configured otherwise.
 */
function deploymentRegion(): { app: string | null; databaseHost: string | null } {
  const app = process.env.RAILWAY_REPLICA_REGION ?? process.env.RAILWAY_REGION ?? null;
  let databaseHost: string | null = null;
  if (process.env.DATABASE_URL) {
    try {
      databaseHost = new URL(process.env.DATABASE_URL).hostname;
    } catch {
      databaseHost = null;
    }
  }
  return { app, databaseHost };
}

export async function buildApp(opts: {
  db: Db;
  hub: WsHub;
  jwtSecret: string;
  matchConfigs?: Map<string, MatchConfig>;
  /** A separate, small pool, so busy chat can't use up the connections balls need. Defaults to `db`. */
  chatDb?: Db;
  /** Defaults to the word list alone. */
  moderate?: Moderator;
  /** Picks a lookup for questions the common ones don't cover. Without it only those are answered. */
  pickLookup?: PickLookup;
  /** Only true where Railway's proxy sets X-Real-IP. */
  behindRailway?: boolean;
  /** The public half of the push keys. Without it alerts are off. */
  pushPublicKey?: string | null;
  /** For balls bowled by POST /simulate. */
  onBallSent?: OnBallSent;
}) {
  const app = Fastify({ logger: false });

  await app.register(authPlugin, { secret: opts.jwtSecret });

  app.get('/api/health', async () => ({ status: 'ok', region: deploymentRegion() }));

  registerAuthRoutes(app, opts.db);
  registerMatchesRoutes(app, opts.db, opts.hub);
  registerPredictionsRoutes(app, {
    db: opts.db,
    hub: opts.hub,
    matchConfigs: opts.matchConfigs ?? new Map(),
    onBallSent: opts.onBallSent,
  });
  registerChatRoutes(app, { db: opts.chatDb ?? opts.db, hub: opts.hub, moderate: opts.moderate ?? createModerator() });
  registerAskRoutes(app, {
    db: opts.chatDb ?? opts.db,
    matchConfigs: opts.matchConfigs ?? new Map(),
    pick: opts.pickLookup,
    behindRailway: opts.behindRailway,
  });
  registerPushRoutes(app, { db: opts.chatDb ?? opts.db, publicKey: opts.pushPublicKey ?? null });
  await registerWs(app, opts.hub);

  // Proves role enforcement server-side; the real admin-only surface is
  // POST /api/matches/:id/simulate, registered above.
  app.get('/api/admin/ping', { preHandler: app.requireAdmin }, async () => ({ ok: true }));

  await registerWebStatic(app);

  return app;
}
