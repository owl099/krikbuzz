import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { createServer as createViteServer, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';
import { chromium, type Browser } from 'playwright';
import { buildApp } from '../src/server/app.js';
import type { Picked } from '../src/server/ask/ai.js';
import { balls } from '../src/server/db/schema.js';
import { toBallMessage, type BallRow } from '../src/shared/types.js';
import { bowlNextBall, ensureMatchRow } from '../src/server/simulator/bowl.js';
import { WsHub } from '../src/server/ws/hub.js';
import { JAIPUR, KOCHI } from '../src/shared/roster.js';
import { getTestDb, truncateAll } from './setup/db.js';

const MATCH = 'demo';
const config = { oversLimit: 20, teamA: JAIPUR, teamB: KOCHI };

describe('Ask screen and fresh lines, with a real browser', () => {
  const { db, close } = getTestDb();
  const hub = new WsHub(
    async (matchId, since) =>
      (await db.select().from(balls).where(and(eq(balls.matchId, matchId), gt(balls.seq, since))).orderBy(asc(balls.seq))).map((row) => toBallMessage(row as BallRow)),
    async (matchId) => (await db.select({ max: sql<number>`coalesce(max(${balls.seq}), 0)::int` }).from(balls).where(eq(balls.matchId, matchId)))[0]!.max,
  );
  const pick = vi.fn(async (): Promise<Picked | null> => null);
  let app: FastifyInstance;
  let vite: ViteDevServer;
  let browser: Browser;
  let base: string;

  beforeAll(async () => {
    app = await buildApp({ db, hub, jwtSecret: 'e2e-secret', matchConfigs: new Map([[MATCH, config]]), pickLookup: () => pick() });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const port = (app.server.address() as { port: number }).port;
    vite = await createViteServer({
      root: fileURLToPath(new URL('../src/web', import.meta.url)),
      cacheDir: fileURLToPath(new URL('../node_modules/.vite-e2e-ask', import.meta.url)),
      logLevel: 'error',
      plugins: [react()],
      server: { host: '127.0.0.1', port: 0, proxy: { '/api': `http://127.0.0.1:${port}`, '/ws': { target: `ws://127.0.0.1:${port}`, ws: true } } },
    });
    await vite.listen();
    base = `http://127.0.0.1:${(vite.httpServer!.address() as { port: number }).port}`;
    browser = await chromium.launch();
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
    await vite?.close();
    await app?.close();
    await close();
  });
  beforeEach(async () => {
    await truncateAll(db);
    await ensureMatchRow(db, MATCH, config);
  });

  async function bowlSix() {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.9999);
    try {
      await bowlNextBall({ db, hub, matchId: MATCH, config });
    } finally {
      random.mockRestore();
    }
  }
  async function open(path: string) {
    const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(base + path, { waitUntil: 'domcontentloaded' });
    await vi.waitFor(() => expect(hub.subscriberCount(MATCH)).toBeGreaterThan(0), 8_000);
    return { page, errors };
  }

  it('a guest taps a suggestion, types a question, sees it loading, and keeps the text when it fails', async () => {
    await bowlSix();
    const { page, errors } = await open('/ask');
    await page.getByRole('button', { name: 'How many wides?' }).click();
    await page.getByText('No wides in this match so far.').waitFor();
    await page.getByText('From the scorecard, up to ball 0.1').waitFor();
    expect(await page.getByRole('button', { name: /mic|voice|speak/i }).count()).toBe(0);

    let answer!: (p: Picked) => void;
    pick.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const box = page.getByPlaceholder('Ask about this match');
    await box.fill('something only the AI gets');
    await box.press('Enter');
    await page.getByText('Looking it up…').waitFor();
    expect(await page.getByRole('button', { name: 'Ask', exact: true }).isDisabled()).toBe(true);
    answer('score');
    await page.getByText('Jaipur are 6/0 after 0.1 overs.').waitFor();
    expect(await box.inputValue()).toBe('');

    await page.route('**/ask', (r) => (r.request().method() === 'POST' ? r.abort() : r.continue()));
    await box.fill('who is batting?');
    await box.press('Enter');
    await page.getByText('No answer. Check your connection').waitFor();
    expect(await box.inputValue()).toBe('who is batting?');
    await page.unroute('**/ask');

    // The seventh within a minute is refused, and says so.
    for (const q of ['score', 'target', 'sixes', 'fours']) {
      await box.fill(q);
      await box.press('Enter');
      await vi.waitFor(async () => expect(await page.getByRole('button', { name: 'Ask', exact: true }).isEnabled()).toBe(true));
    }
    await box.fill('extras');
    await box.press('Enter');
    await page.getByText('Up to 6 questions a minute').waitFor();
    expect(errors).toEqual([]);
    await page.context().close();
  }, 30_000);

  it('a fresh line replaces the ready-made one on the Live screen', async () => {
    const { page, errors } = await open('/');
    await bowlSix();
    const log = page.getByRole('log', { name: 'Ball by ball' });
    await log.locator('article').waitFor();
    const text = 'Six! R. Shah gets the scorers busy at once!';
    hub.broadcastCommentary(MATCH, { type: 'commentary', seq: 1, text });
    await log.getByText(text).waitFor();
    hub.broadcastCommentary(MATCH, { type: 'commentary', seq: 99, text: 'for a ball this page never had' });
    await bowlSix();
    await vi.waitFor(async () => expect(await log.locator('article').count()).toBe(2));
    expect(await log.getByText('never had').count()).toBe(0);
    expect(errors).toEqual([]);
    await page.context().close();
  }, 30_000);
});
