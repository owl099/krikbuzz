import Fastify from 'fastify';
import type { Db } from './db/client.js';
import { authPlugin } from './auth/plugin.js';
import { registerAuthRoutes } from './auth/routes.js';
import { registerMatchesRoutes } from './matches/routes.js';
import { registerPredictionsRoutes } from './matches/predictions-routes.js';
import { registerWs } from './ws/plugin.js';
import { registerWebStatic } from './web-static.js';
import type { WsHub } from './ws/hub.js';
import type { MatchConfig } from '../shared/reducer.js';

export async function buildApp(opts: {
  db: Db;
  hub: WsHub;
  jwtSecret: string;
  matchConfigs?: Map<string, MatchConfig>;
}) {
  const app = Fastify({ logger: false });

  await app.register(authPlugin, { secret: opts.jwtSecret });

  app.get('/api/health', async () => ({ status: 'ok' }));

  registerAuthRoutes(app, opts.db);
  registerMatchesRoutes(app, opts.db);
  registerPredictionsRoutes(app, {
    db: opts.db,
    hub: opts.hub,
    matchConfigs: opts.matchConfigs ?? new Map(),
  });
  await registerWs(app, opts.hub);

  // Proves role enforcement server-side; the real admin-only surface is
  // POST /api/matches/:id/simulate, registered above.
  app.get('/api/admin/ping', { preHandler: app.requireAdmin }, async () => ({ ok: true }));

  await registerWebStatic(app);

  return app;
}
