import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { createServer as createViteServer, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';
import { chromium, type Browser, type Page } from 'playwright';
import { buildApp } from '../src/server/app.js';
import { balls } from '../src/server/db/schema.js';
import { bowlNextBall, ensureMatchRow, type OnBallSent } from '../src/server/simulator/bowl.js';
import { createSummaries } from '../src/server/summary/summary.js';
import { WsHub } from '../src/server/ws/hub.js';
import type { MatchConfig } from '../src/shared/reducer.js';
import { JAIPUR, KOCHI } from '../src/shared/roster.js';
import { toBallMessage, type BallRow } from '../src/shared/types.js';
import { getTestDb, truncateAll } from './setup/db.js';

const MATCH_ID = 'demo';
const config: MatchConfig = { oversLimit: 20, teamA: JAIPUR, teamB: KOCHI };
const ONE = 0.5;
const CARD = 'a[href="/summary"]';

describe('the innings summary, with a real browser', () => {
  const { db, close } = getTestDb();
  let hub: WsHub;
  let app: FastifyInstance;
  let vite: ViteDevServer;
  let browser: Browser;
  let base: string;
  let onBallSent: OnBallSent;

  beforeAll(async () => {
    hub = new WsHub(
      async (matchId, since) => (await db.select().from(balls).where(and(eq(balls.matchId, matchId), gt(balls.seq, since))).orderBy(asc(balls.seq))).map((row) => toBallMessage(row as unknown as BallRow)),
      async (matchId) => (await db.select({ max: sql<number>`coalesce(max(${balls.seq}), 0)::int` }).from(balls).where(eq(balls.matchId, matchId)))[0]?.max ?? 0,
    );
    app = await buildApp({ db, hub, jwtSecret: 'e2e-secret' });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const api = `127.0.0.1:${(app.server.address() as { port: number }).port}`;
    vite = await createViteServer({
      root: fileURLToPath(new URL('../src/web', import.meta.url)),
      cacheDir: fileURLToPath(new URL('../node_modules/.vite-e2e-summary', import.meta.url)),
      logLevel: 'error',
      plugins: [react()],
      server: { host: '127.0.0.1', port: 0, proxy: { '/api': `http://${api}`, '/ws': { target: `ws://${api}`, ws: true } } },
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
    await ensureMatchRow(db, MATCH_ID, config);
    onBallSent = createSummaries({ db, hub, daily: 150 });
    await bowl(119);
  });

  async function bowl(n: number, value = ONE) {
    const random = vi.spyOn(Math, 'random').mockReturnValue(value);
    for (let i = 0; i < n; i++) await bowlNextBall({ db, hub, matchId: MATCH_ID, config, onBallSent });
    random.mockRestore();
  }
  async function open(path: string, blockSocket = false): Promise<Page> {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    if (blockSocket) await page.routeWebSocket('**/ws*', (ws) => ws.close());
    await page.goto(`${base}${path}`, { waitUntil: 'domcontentloaded' });
    // Set once per load, so a reload would lose it.
    await page.evaluate(() => ((window as any).sameLoad = true));
    return page;
  }
  const notReloaded = (page: Page) => page.evaluate(() => (window as any).sameLoad === true);

  it('reaches a page whose WebSocket is blocked, without a reload', async () => {
    const page = await open('/', true);
    await page.getByText('Updating every few seconds').waitFor({ timeout: 15_000 });
    expect(await page.locator(CARD).count()).toBe(0);
    await bowl(1);
    await page.getByText('Jaipur finish on 120/0').waitFor({ timeout: 10_000 });
    expect(await page.locator('[role="status"]').first().innerText()).toContain('Updating every few seconds');
    expect(await notReloaded(page)).toBe(true);
    await page.close();
  }, 45_000);

  it('appears on Live as the innings ends, opens in full, and moves on to the result', async () => {
    const page = await open('/');
    await page.getByText('Live', { exact: true }).first().waitFor();
    await bowl(1);
    await page.locator(CARD).filter({ hasText: 'Jaipur finish on 120/0' }).waitFor({ timeout: 5_000 });
    expect(await notReloaded(page)).toBe(true);
    await page.locator(CARD).click();
    await page.getByRole('heading', { name: 'How they got there' }).waitFor();
    expect(await page.locator('ol li').count()).toBe(3);
    const text = await page.locator('body').innerText();
    for (const part of ['Innings break', '120/0', '20 overs at 6.00 an over. Kochi Tides need 121.', 'Taken from the scorecard.']) expect(text).toContain(part);
    expect(text).toMatch(/off \d+ balls/);
    expect(text).not.toMatch(/From \d+ balls? faced/); // the sentence has just said so
    expect(text).toMatch(/From over/); // the others still say where they came from
    await page.getByRole('link', { name: 'Call over 1' }).waitFor({ timeout: 5_000 });
    await bowl(120);
    await page.getByRole('heading', { name: 'Match tied', exact: true }).waitFor({ timeout: 5_000 });
    const scores = async () => (await page.locator('dl > div').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
    const both = ['Jaipur 20.0 ov 120/0', 'Kochi Tides 20.0 ov 120/0'];
    await expect.poll(scores).toEqual(both);
    // Still both once the next match has replaced this one's balls on the page, and for someone who opens it then.
    await bowl(1);
    await page.getByText('Last match', { exact: true }).waitFor({ timeout: 5_000 });
    await expect.poll(scores).toEqual(both);
    await page.reload();
    await expect.poll(scores, { timeout: 5_000 }).toEqual(both);
    await page.close();
  }, 45_000);

  it('says "Last match:" from the first ball of the next match, on the card and the page', async () => {
    await bowl(1);
    const [live, full] = [await open('/'), await open('/summary')];
    await live.getByText('Live', { exact: true }).first().waitFor();
    await live.locator(CARD).filter({ hasText: 'Jaipur finish on 120/0' }).waitFor();
    await bowl(1); // the second innings is still the same match
    await live.getByText('Kochi Tides chasing 121').waitFor();
    expect(await live.locator(CARD).innerText()).not.toContain('Last match');
    await bowl(119);
    await live.locator(CARD).filter({ hasText: 'Match tied' }).waitFor({ timeout: 5_000 });
    await full.getByRole('heading', { name: 'Match tied', exact: true }).waitFor({ timeout: 5_000 });
    expect(await live.locator(CARD).innerText()).not.toContain('Last match');
    await bowl(1);
    await live.locator(CARD).filter({ hasText: 'Last match: Match tied' }).waitFor({ timeout: 5_000 });
    await full.getByText('Last match', { exact: true }).waitFor({ timeout: 5_000 });
    await full.getByRole('heading', { name: 'Match tied', exact: true }).waitFor();
    // And for someone who opens it now.
    await live.reload();
    await live.locator(CARD).filter({ hasText: 'Last match: Match tied' }).waitFor({ timeout: 5_000 });
    await bowl(119); // this match's own first innings takes over
    await live.locator(CARD).filter({ hasText: /^(?!.*Last match).*finish on 120\/0/ }).waitFor({ timeout: 5_000 });
    await live.close();
    await full.close();
  }, 60_000);

  it('is there for someone who comes late, and after a reconnect', async () => {
    const page = await open('/');
    await page.locator('header [role="status"]').getByText('Live', { exact: true }).waitFor(); // connected; the tabs say Live while it's still loading
    // Ends while this page is cut off: what the socket sent then is lost.
    await page.context().setOffline(true);
    hub.closeAll();
    await bowl(1);
    const late = await open('/summary');
    await late.getByRole('heading', { name: 'Jaipur finish on' }).waitFor({ timeout: 5_000 });
    await late.close();
    await page.context().setOffline(false);
    await page.locator(CARD).waitFor({ timeout: 25_000 });
    expect(await notReloaded(page)).toBe(true);
    await page.close();
  }, 45_000);
});
