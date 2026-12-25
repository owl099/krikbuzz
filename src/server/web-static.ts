import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';

/**
 * Serves the built web app (`vite build`'s `dist/web`) from the same
 * server as `/api` and `/ws`, if it exists -- a no-op otherwise, so
 * `npm test`/`npm run dev` without a build present are unaffected.
 *
 * `index.html` is always read fresh off disk with `no-store` (a redeploy
 * changes which hashed asset filenames it references, so it must never be
 * cached); the hashed files under `assets/` get a long, immutable cache
 * since a content change always means a new filename.
 */
export async function registerWebStatic(app: FastifyInstance): Promise<void> {
  const webDist = fileURLToPath(new URL('../../dist/web', import.meta.url));
  if (!existsSync(webDist)) return;

  const assetsDir = path.join(webDist, 'assets');
  if (existsSync(assetsDir)) {
    await app.register(fastifyStatic, {
      root: assetsDir,
      prefix: '/assets/',
      cacheControl: true,
      maxAge: '1y',
      immutable: true,
    });
  }

  const indexHtmlPath = path.join(webDist, 'index.html');

  // SPA fallback: any GET that isn't /api or /ws gets the app shell, so
  // client-side routes (e.g. /login) work on a full page load too.
  app.setNotFoundHandler((request, reply) => {
    if (request.raw.method === 'GET' && !request.url.startsWith('/api') && request.url !== '/ws') {
      reply.header('Cache-Control', 'no-store').type('text/html').send(readFileSync(indexHtmlPath));
      return;
    }
    reply.code(404).send({ error: 'Not found' });
  });
}
