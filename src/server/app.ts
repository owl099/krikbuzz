import Fastify from 'fastify';
import type { Db } from './db/client.js';
import { authPlugin } from './auth/plugin.js';
import { registerAuthRoutes } from './auth/routes.js';
import { registerMatchesRoutes } from './matches/routes.js';
import { registerWs } from './ws/plugin.js';
import type { WsHub } from './ws/hub.js';

export async function buildApp(opts: { db: Db; hub: WsHub; jwtSecret: string }) {
  const app = Fastify({ logger: false });

  await app.register(authPlugin, { secret: opts.jwtSecret });

  app.get('/api/health', async () => ({ status: 'ok' }));

  registerAuthRoutes(app, opts.db);
  registerMatchesRoutes(app, opts.db);
  await registerWs(app, opts.hub);

  // Proves role enforcement server-side (M1); the real admin-only surface
  // (POST /api/matches/:id/simulate) is out of scope for this step.
  app.get('/api/admin/ping', { preHandler: app.requireAdmin }, async () => ({ ok: true }));

  return app;
}
