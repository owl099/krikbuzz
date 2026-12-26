import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { createServer as createViteServer } from 'vite';
import react from '@vitejs/plugin-react';
import { chromium } from 'playwright';
import { buildApp } from '../src/server/app.js';
import { WsHub } from '../src/server/ws/hub.js';
import { balls, matches } from '../src/server/db/schema.js';
import { toBallMessage, type BallRow } from '../src/shared/types.js';
import { computeScorecard } from '../src/shared/scorecard.js';
import { ensureMatchRow, bowlNextBall } from '../src/server/simulator/bowl.js';
import { JAIPUR, KOCHI } from '../src/shared/roster.js';
import { getTestDb, truncateAll } from './setup/db.js';
import type { MatchConfig } from '../src/shared/reducer.js';

// Matches the frontend's hardcoded demo match id (src/web/src/pages/LivePage.tsx).
const MATCH_ID = 'demo';

function webRoot(): string {
  return fileURLToPath(new URL('../src/web', import.meta.url));
}

describe('WS-down fallback: polling kicks in and hands back cleanly, with a real browser', () => {
  it(
    'blocks the WebSocket entirely; the UI falls back to polling with no missed or repeated balls, and never falsely claims to be Live',
    async () => {
      const { db, close } = getTestDb();
      await truncateAll(db);

      const hub = new WsHub(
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

      const config: MatchConfig = { oversLimit: 20, teamA: JAIPUR, teamB: KOCHI };
      await ensureMatchRow(db, MATCH_ID, config);

      const app = await buildApp({ db, hub, jwtSecret: 'e2e-secret', matchConfigs: new Map([[MATCH_ID, config]]) });
      await app.listen({ port: 0, host: '127.0.0.1' });
      const address = app.server.address();
      if (!address || typeof address === 'string') throw new Error('expected a TCP address');
      const apiPort = address.port;

      // Bowls faster than real time (production ticks every 2.5s) so the
      // test doesn't need to wait that long for enough balls to matter.
      let bowling = true;
      const tickLoop = (async () => {
        while (bowling) {
          await bowlNextBall({ db, hub, matchId: MATCH_ID, config });
          await new Promise((resolve) => setTimeout(resolve, 500));
        }
      })();

      const vite = await createViteServer({
        root: webRoot(),
        cacheDir: fileURLToPath(new URL('../node_modules/.vite-e2e-fallback', import.meta.url)),
        logLevel: 'error',
        plugins: [react()],
        server: {
          host: '127.0.0.1',
          port: 0,
          strictPort: false,
          proxy: {
            '/api': `http://127.0.0.1:${apiPort}`,
            '/ws': { target: `ws://127.0.0.1:${apiPort}`, ws: true },
          },
        },
      });
      await vite.listen();
      const viteAddress = vite.httpServer?.address();
      if (!viteAddress || typeof viteAddress === 'string') throw new Error('expected a TCP address');
      const webBase = `http://127.0.0.1:${viteAddress.port}`;

      const browser = await chromium.launch();
      try {
        const page = await browser.newPage({ viewport: { width: 390, height: 844 } });

        // Every WS connection attempt is taken over and immediately closed,
        // without ever reaching the real server -- simulates "can't connect".
        await page.routeWebSocket('**/ws*', (ws) => {
          ws.close();
        });

        await page.goto(`${webBase}/`, { waitUntil: 'domcontentloaded' });

        // "Reconnecting" first (within the 5s grace period)...
        await page.waitForSelector('text=Reconnecting', { timeout: 8_000 });
        // ...then the fallback engages once the WS has stayed down 5s.
        await page.waitForSelector('text=Updating every few seconds', { timeout: 10_000 });

        // Let several poll cycles (every 3s) run while more balls are bowled.
        await page.waitForTimeout(9_000);

        // Freeze the match, then give the fallback one more cycle to fully
        // catch up before comparing against ground truth -- no more moving
        // target, so this is an exact comparison, not a timing-tolerant one.
        bowling = false;
        await tickLoop;
        await page.waitForTimeout(4_000);

        const matchRow = await db.query.matches.findFirst({ where: eq(matches.id, MATCH_ID) });
        if (!matchRow) throw new Error('match row disappeared');
        const inningsBalls = await db
          .select()
          .from(balls)
          .where(and(eq(balls.matchId, MATCH_ID), eq(balls.round, matchRow.round), eq(balls.innings, matchRow.innings)));
        const expected = computeScorecard(inningsBalls);

        const scoreText = await page.locator('header span.font-khand').first().innerText();
        expect(scoreText.replace(/\s/g, '')).toBe(`${expected.runs}/${expected.wickets}`);

        // Never recovered to "Live" -- confirms this genuinely exercised the
        // fallback path throughout, not a WS reconnect that slipped through.
        const statusText = await page.locator('[role="status"]').first().innerText();
        expect(statusText).toContain('Updating every few seconds');

        await browser.close();
        await vite.close();
        bowling = false;
        await app.close();
        await close();
      } catch (err) {
        bowling = false;
        await browser.close().catch(() => {});
        await vite.close().catch(() => {});
        await app.close().catch(() => {});
        await close().catch(() => {});
        throw err;
      }
    },
    60_000,
  );
});
