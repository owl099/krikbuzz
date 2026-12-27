import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { createServer as createViteServer, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';
import { chromium, type Browser, type Page } from 'playwright';
import { buildApp } from '../src/server/app.js';
import { WsHub } from '../src/server/ws/hub.js';
import { balls, matches, predictions, users } from '../src/server/db/schema.js';
import { toBallMessage, type BallRow } from '../src/shared/types.js';
import { computeScorecard } from '../src/shared/scorecard.js';
import { bowlNextBall, ensureMatchRow } from '../src/server/simulator/bowl.js';
import { JAIPUR, KOCHI } from '../src/shared/roster.js';
import type { MatchConfig } from '../src/shared/reducer.js';
import { getTestDb, truncateAll } from './setup/db.js';

const MATCH_ID = 'demo';
const config: MatchConfig = { oversLimit: 20, teamA: JAIPUR, teamB: KOCHI };

// What decideOutcome makes of a constant random().
const FOUR = 0.94;
const ONE = 0.5;
const DOT = 0.3;
const WICKET = 0.1;
const WIDE = 0.01;

describe('Predict and Scorecard screens, with a real browser', () => {
  const { db, close } = getTestDb();
  let hub: WsHub;
  let app: FastifyInstance;
  let vite: ViteDevServer;
  let browser: Browser;
  let base: string;

  beforeAll(async () => {
    hub = new WsHub(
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
    app = await buildApp({ db, hub, jwtSecret: 'e2e-secret', matchConfigs: new Map([[MATCH_ID, config]]) });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const api = app.server.address();
    if (!api || typeof api === 'string') throw new Error('expected a TCP address');

    vite = await createViteServer({
      root: fileURLToPath(new URL('../src/web', import.meta.url)),
      cacheDir: fileURLToPath(new URL('../node_modules/.vite-e2e-screens', import.meta.url)),
      logLevel: 'error',
      plugins: [react()],
      server: {
        host: '127.0.0.1',
        port: 0,
        proxy: {
          '/api': `http://127.0.0.1:${api.port}`,
          '/ws': { target: `ws://127.0.0.1:${api.port}`, ws: true },
        },
      },
    });
    await vite.listen();
    const web = vite.httpServer?.address();
    if (!web || typeof web === 'string') throw new Error('expected a TCP address');
    base = `http://127.0.0.1:${web.port}`;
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
  });

  async function bowl(outcome: number, times = 1) {
    for (let i = 0; i < times; i++) {
      const random = vi.spyOn(Math, 'random').mockReturnValue(outcome);
      try {
        await bowlNextBall({ db, hub, matchId: MATCH_ID, config });
      } finally {
        random.mockRestore();
      }
    }
  }

  async function signup(name: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: { name, email: `${name}@e2e.test`.toLowerCase(), password: 'hunter22' },
    });
    return res.json() as { token: string; user: { id: string } };
  }

  async function savePick(token: string, innings: number, over: number, bucket: string) {
    const res = await app.inject({
      method: 'POST',
      url: `/api/matches/${MATCH_ID}/predictions`,
      headers: { authorization: `Bearer ${token}` },
      payload: { innings, over, bucket },
    });
    expect(res.statusCode).toBe(201);
  }

  /** Opens a page in its own browser context; counts its leaderboard requests. */
  async function open(path: string, auth?: unknown) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    if (auth) await context.addInitScript((a) => localStorage.setItem('krikbuzz:auth', JSON.stringify(a)), auth);
    const page = await context.newPage();
    const seen = { leaderboardRequests: 0, errors: [] as string[] };
    page.on('request', (r) => {
      if (r.url().endsWith('/leaderboard')) seen.leaderboardRequests++;
    });
    page.on('pageerror', (e) => seen.errors.push(String(e)));
    const socket = page.waitForEvent('websocket');
    await page.goto(`${base}${path}`, { waitUntil: 'domcontentloaded' });
    await (await socket).waitForEvent('framesent', { timeout: 500 }).catch(() => {});
    return { page, seen, done: () => context.close() };
  }

  const see = (page: Page, text: string | RegExp) => page.getByText(text).first().waitFor({ timeout: 8_000 });

  it('pick, watch it lock and move with every ball, then score -- list from the WS, no refetch', async () => {
    const auth = await signup('Asha');
    const { page, seen, done } = await open('/predict', auth);

    await see(page, 'Right range 10 points, next to it 3.');
    await page.getByRole('button', { name: 'Choose a range' }).click();
    await see(page, 'Tap 0–5, 6–10 or 11+.');
    await page.getByRole('button', { name: '11+' }).click();
    await page.getByRole('button', { name: 'Save pick' }).click();
    await see(page, '11+ saved for over 1.');

    await bowl(FOUR);
    await see(page, 'Over 1, locked');
    await see(page, '4 runs so far, 5 balls left');
    await bowl(ONE);
    await see(page, '5 runs so far, 4 balls left');
    await bowl(FOUR);
    await see(page, '9 runs so far, 3 balls left');

    await bowl(ONE, 3); // over done: 12 runs
    const mine = page.locator('li[aria-current=true]');
    await expect.poll(async () => (await mine.count()) && (await mine.innerText()).split(/\s+/).join(' '), { timeout: 8_000 }).toBe('1 You 10');
    await bowl(DOT);
    await see(page, 'Over 1, scored');
    await see(page, 'You said 11+, it went for 12');

    await bowl(DOT, 5);
    await page.waitForTimeout(3_500); // longer than the own-row lookup's delay
    expect(seen.leaderboardRequests).toBe(1); // the first paint only, two scored overs later
    expect(seen.errors).toEqual([]);
    await done();
  }, 40_000);

  it('a fan outside the top 50 still sees their real rank, from one extra lookup', async () => {
    const auth = await signup('Tara');
    const others = await db
      .insert(users)
      .values(Array.from({ length: 55 }, (_, i) => ({ email: `f${i}@e2e.test`, passwordHash: 'x', name: `Fan ${i}` })))
      .returning();
    await db.insert(predictions).values(
      others.map((u) => ({ matchId: MATCH_ID, round: 0, userId: u.id, innings: 1, over: 20, bucket: '0-5', points: 10, scoredAt: new Date() })),
    );
    await savePick(auth.token, 1, 1, '0-5');
    const { page, seen, done } = await open('/predict', auth);
    await see(page, 'Fan 0');

    await bowl(FOUR, 2);
    await bowl(DOT, 4); // 8 runs: one bucket out, 3 points
    const mine = page.locator('li[aria-current=true]');
    await expect.poll(async () => (await mine.count()) && (await mine.innerText()).split(/\s+/).join(' '), { timeout: 8_000 }).toBe('56 You 3');
    expect(await page.locator('ol > li').count()).toBe(51);
    expect(seen.leaderboardRequests).toBe(2);
    await done();
  }, 40_000);

  it('a failed leaderboard leaves the rest of the page working, and Retry recovers it', async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    await page.route('**/leaderboard', (route) => route.abort());
    await page.goto(`${base}/predict`, { waitUntil: 'domcontentloaded' });
    await see(page, 'Couldn’t load the leaderboard');
    await see(page, 'Runs in over 1?');

    await page.unroute('**/leaderboard');
    await page.getByRole('button', { name: 'Retry' }).click();
    await see(page, 'No picks yet in this match');
    expect(await page.getByText('Couldn’t load the leaderboard').count()).toBe(0);
    await context.close();
  }, 40_000);

  it('a guest sees the board, and a pick survives logging in and coming back', async () => {
    const { page, done } = await open('/predict');
    await see(page, 'Log in to join the leaderboard');
    await page.getByRole('button', { name: '6–10' }).click();
    await page.getByRole('button', { name: 'Log in to play' }).click();
    await page.waitForURL('**/login');
    await page.getByLabel(/name/i).fill('Gita');
    await page.getByLabel(/email/i).fill('gita@e2e.test');
    await page.getByLabel(/password/i).fill('hunter22');
    await page.locator('form button[type=submit]').click();
    await page.waitForURL('**/predict');
    await see(page, '6–10 saved for over 1.');
    expect(await db.select().from(predictions)).toHaveLength(1);
    await done();
  }, 40_000);

  it('an over the innings never reached says so; Scorecard follows both innings and matches the database', async () => {
    const auth = await signup('Ravi');
    const predict = await open('/predict', auth);
    const card = await open('/card');
    await see(card.page, 'Waiting for the first ball…');

    await bowl(FOUR);
    await savePick(auth.token, 1, 2, '6-10');
    await bowl(WICKET, 5);
    await bowl(WICKET); // over 2 under way, 6 down
    await savePick(auth.token, 1, 3, '0-5');
    await see(card.page, 'Yet to bat: T. Singh, L. Das, S. Bhati, H. Rao');
    await card.page.getByRole('tab', { name: 'Kochi' }).click();
    await see(card.page, 'Innings 2 hasn’t started yet');

    await bowl(WICKET, 4); // all out in over 2: over 3 will never be bowled
    await see(predict.page, 'Over not bowled, no points');
    await see(predict.page, 'Over 2, scored');

    await bowl(FOUR, 2);
    await bowl(ONE);
    const [match] = await db.select().from(matches).where(eq(matches.id, MATCH_ID));
    expect(match!.innings).toBe(1); // target 5, reached on the second four: next round already under way
    const round0 = await db.select().from(balls).where(eq(balls.round, 0));
    const first = computeScorecard(round0.filter((b) => b.innings === 1));
    const second = computeScorecard(round0.filter((b) => b.innings === 2));
    expect([first.runs, first.wickets, second.runs]).toEqual([4, 10, 8]);

    // The next round's first ball replaced the finished one on the page.
    await card.page.getByRole('tab', { name: 'Jaipur 1/0' }).waitFor({ timeout: 8_000 });
    expect(await card.page.getByRole('tab', { name: 'Jaipur 1/0' }).getAttribute('aria-selected')).toBe('true');
    await see(card.page, 'Total, 0.1 ov');
    expect([...predict.seen.errors, ...card.seen.errors]).toEqual([]);
    await predict.done();
    await card.done();
  }, 40_000);

  it('Live on a phone: a short Predict box that opens, saves and closes; guests come back; the facing batter is marked', async () => {
    await bowl(ONE); // Shah takes a single, so Verma faces
    const { page, done } = await open('/');
    const box = page.getByRole('region', { name: 'Predict the next over' });
    await box.getByRole('button', { name: 'Log in to play' }).click();
    await page.waitForURL('**/login');
    await page.getByLabel(/name/i).fill('Mira');
    await page.getByLabel(/email/i).fill('mira@e2e.test');
    await page.getByLabel(/password/i).fill('hunter22');
    await page.locator('form button[type=submit]').click();
    await page.waitForURL(`${base}/`);

    await page.getByRole('heading', { name: 'Jaipur v Kochi Tides' }).waitFor();
    await see(page, 'Simulated match');
    const crease = page.getByRole('region', { name: 'At the crease' }).locator('span.font-semibold');
    expect(await crease.filter({ hasText: 'facing' }).first().innerText()).toMatch(/^A\. Verma 0 \(0\)\s*facing$/);

    expect((await box.boundingBox())!.height).toBeLessThan(110); // it was 161
    expect(await box.getByRole('button', { name: '6–10' }).count()).toBe(0);
    await box.getByRole('button', { name: 'Choose a range' }).click();
    await box.getByRole('button', { name: '6–10' }).click();
    await box.getByRole('button', { name: 'Save pick' }).click();
    await box.getByRole('heading', { name: 'Over 2: 6–10 saved' }).waitFor();
    expect(await box.getByRole('button').count()).toBe(0);
    expect(await db.select().from(predictions)).toMatchObject([{ over: 2, bucket: '6-10' }]);
    await done();
  }, 40_000);

  it.each([320, 390])('at %i px every ball of a long over fits on Live', async (width) => {
    const { page, done } = await open('/');
    await page.setViewportSize({ width, height: 844 });
    await bowl(WIDE, 8);
    await bowl(ONE, 5); // 13 balls, one still to come
    const chips = page.getByRole('region', { name: 'This over' }).locator('span.rounded-full');
    await expect.poll(() => chips.count(), { timeout: 8_000 }).toBe(13);
    for (const chip of await chips.all()) {
      const box = (await chip.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    await done();
  }, 40_000);

  it('the finished round is never shown as the next round\'s score, and tabs name who really batted', async () => {
    await bowl(WICKET, 10); // Jaipur all out for 0, target 1
    const card = await open('/card');
    const live = await open('/');
    await bowl(ONE); // Kochi win; the match row is already on the next round
    await card.page.getByRole('tab', { name: 'Kochi 1/0' }).waitFor({ timeout: 8_000 });
    await see(live.page, 'Waiting for the first ball…');
    await expect.poll(() => live.page.locator('header span.font-khand').first().innerText()).toBe('0/0');
    await card.done();
    await live.done();

    // Same page, a round where Kochi batted first.
    const kochi = KOCHI.battingOrder;
    const [row] = await db
      .insert(balls)
      .values({
        matchId: MATCH_ID, seq: 100, round: 1, innings: 1, over: 0, ballInOver: 1, isLegal: true, extraType: null, batterRuns: 4, extraRuns: 0,
        isWicket: false, wicketType: null, dismissedPlayer: null, batsman: kochi[0]!, nonStriker: kochi[1]!, bowler: JAIPUR.bowlers[0]!, commentary: null,
      })
      .returning();
    expect(row).toBeDefined();
    const swapped = await open('/card');
    await swapped.page.getByRole('tab', { name: 'Kochi 4/0' }).waitFor({ timeout: 8_000 });
    expect(await swapped.page.getByRole('tab').allInnerTexts()).toEqual(['Kochi 4/0', 'Jaipur']);
    await swapped.done();
  }, 40_000);
});
