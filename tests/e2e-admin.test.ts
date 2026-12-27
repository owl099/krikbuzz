import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { createServer as createViteServer, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';
import { chromium, type Browser, type Page } from 'playwright';
import { buildApp } from '../src/server/app.js';
import { balls, chat, users } from '../src/server/db/schema.js';
import { bowlNextBall, ensureMatchRow } from '../src/server/simulator/bowl.js';
import { WsHub } from '../src/server/ws/hub.js';
import { JAIPUR, KOCHI } from '../src/shared/roster.js';
import { toBallMessage, type BallRow } from '../src/shared/types.js';
import { getTestDb, truncateAll } from './setup/db.js';
import { canTap, scrollDown } from './setup/scroll.js';

const MATCH = 'demo';
const config = { oversLimit: 20, teamA: JAIPUR, teamB: KOCHI };
interface Login {
  token: string;
  user: { id: string; role: string; name: string };
}

describe('admin screen, matches list and laptop layout, with a real browser', () => {
  const { db, close } = getTestDb();
  let hub: WsHub;
  let app: FastifyInstance;
  let vite: ViteDevServer;
  let browser: Browser;
  let base: string;
  let fan: Login;
  let admin: Login;

  beforeAll(async () => {
    hub = new WsHub(
      async (matchId, since) => (await db.select().from(balls).where(and(eq(balls.matchId, matchId), gt(balls.seq, since))).orderBy(asc(balls.seq))).map((row) => toBallMessage(row as unknown as BallRow)),
      async (matchId) => (await db.select({ max: sql<number>`coalesce(max(${balls.seq}), 0)::int` }).from(balls).where(eq(balls.matchId, matchId)))[0]?.max ?? 0,
    );
    app = await buildApp({ db, hub, jwtSecret: 'e2e-secret', matchConfigs: new Map([[MATCH, config]]) });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const api = `127.0.0.1:${(app.server.address() as { port: number }).port}`;
    vite = await createViteServer({
      root: fileURLToPath(new URL('../src/web', import.meta.url)),
      cacheDir: fileURLToPath(new URL('../node_modules/.vite-e2e-admin', import.meta.url)),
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
    await ensureMatchRow(db, MATCH, config);
    for (let i = 0; i < 8; i++) await bowlNextBall({ db, hub, matchId: MATCH, config });
    const account = (name: string, path: string) => app.inject({ method: 'POST', url: `/api/auth/${path}`, payload: { email: `${name}@example.com`, password: 'password1', name } });
    fan = (await account('Fan', 'signup')).json();
    await account('Boss', 'signup');
    await db.update(users).set({ role: 'admin' }).where(eq(users.email, 'boss@example.com'));
    admin = (await account('Boss', 'login')).json();
    await db.insert(chat).values(['first', 'second', 'third'].map((text, i) => ({ matchId: MATCH, userId: i < 2 ? fan.user.id : admin.user.id, text, createdAt: new Date(1_800_000_000_000 + i) })));
  });

  async function open(path: string, as: Login | null, width = 390): Promise<Page> {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    if (as) await page.addInitScript((auth) => localStorage.setItem('krikbuzz:auth', JSON.stringify(auth)), as);
    await page.goto(`${base}${path}`, { waitUntil: 'domcontentloaded' });
    return page;
  }
  const texts = async () => (await db.select().from(chat).orderBy(asc(chat.createdAt))).map((m) => m.text);
  const howManyBalls = async () => (await db.select().from(balls)).length;

  it('the server refuses every admin request from a fan (403) and a guest (401)', async () => {
    const [message] = await db.select().from(chat);
    const requests = [
      ['GET', '/api/admin/ping'],
      ['POST', `/api/matches/${MATCH}/simulate`],
      ['DELETE', `/api/matches/${MATCH}/chat/${message!.id}`],
      ['DELETE', `/api/matches/${MATCH}/chat?userId=${fan.user.id}`],
    ] as const;
    for (const [method, url] of requests) {
      expect((await app.inject({ method, url, headers: { authorization: `Bearer ${fan.token}` } })).statusCode).toBe(403);
      expect((await app.inject({ method, url })).statusCode).toBe(401);
    }
    expect(await howManyBalls()).toBe(8);
    expect(await texts()).toEqual(['first', 'second', 'third']);
  });

  it('a fan sees no admin tools, not even after changing the role saved in the browser', async () => {
    for (const role of ['fan', 'admin']) {
      const page = await open('/admin', { ...fan, user: { ...fan.user, role } });
      await page.getByText('Only admins can open this page.').waitFor();
      expect(await page.getByRole('button', { name: /bowl|delete/i }).count()).toBe(0);
      await page.close();
    }
    const live = await open('/', fan);
    await live.getByRole('button', { name: 'Fan' }).click();
    await live.getByRole('menuitem', { name: 'Log out' }).waitFor();
    for (const path of ['/', '/matches']) {
      await live.goto(`${base}${path}`);
      await live.getByRole('button', { name: 'Fan' }).waitFor();
      expect(await live.getByText('Controls', { exact: true }).count()).toBe(0);
    }
    await live.close();
    const guest = await open('/admin', null);
    await guest.getByText('Log in as an admin to open this page.').waitFor();
    await guest.close();
  }, 30_000);

  it('an admin gets there from the top of the page, bowls a ball and deletes messages', async () => {
    const page = await open('/', admin);
    await page.getByRole('link', { name: 'Controls' }).click();
    await page.getByRole('heading', { name: 'Match controls' }).waitFor();
    await page.getByRole('button', { name: 'Bowl a ball now' }).click();
    await page.getByText('Ball bowled.').waitFor();
    expect(await howManyBalls()).toBe(9);
    await page.getByText('No. 9').waitFor();

    const row = (text: string) => page.locator('li').filter({ hasText: text });
    await row('third').getByRole('button', { name: 'Delete' }).click();
    expect(await texts()).toHaveLength(3); // the first tap only asks
    await row('third').getByRole('button', { name: 'Delete this message' }).click();
    await page.getByText('Message deleted.').waitFor();
    expect(await texts()).toEqual(['first', 'second']);
    await row('first').getByRole('button', { name: 'Delete' }).click();
    await row('first').getByRole('button', { name: 'Delete all from Fan' }).click();
    await page.getByText('No messages.').waitFor();
    expect(await texts()).toEqual([]);
    await page.close();
  }, 30_000);

  it.each([320, 390, 1366])('at %i px Controls and Log out are on Live and Matches, whole and not over anything', async (width) => {
    for (const blocked of [false, true]) {
      const page = await browser.newPage({ viewport: { width, height: 800 } });
      if (blocked) await page.routeWebSocket('**/ws*', (ws) => ws.close()); // the longest status text
      await page.addInitScript((auth) => localStorage.setItem('krikbuzz:auth', JSON.stringify(auth)), admin);
      for (const path of ['/', '/matches']) {
        await page.goto(`${base}${path}`, { waitUntil: 'load' });
        const parts = [page.getByRole('link', { name: 'Controls', exact: true }), page.getByRole('button', { name: 'Log out', exact: true })];
        if (path === '/') parts.push(page.getByRole('link', { name: 'Matches', exact: true }), page.locator('header [role="status"]'), page.locator('header h1'));
        else parts.push(page.getByRole('heading', { name: 'Matches', exact: true }));
        if (path === '/' && blocked) await page.getByText('Updating every few seconds').waitFor({ timeout: 15_000 });
        for (const part of parts) await part.waitFor(); // the loading screen has some of them already
        const boxes = await Promise.all(parts.map(async (p) => (await p.boundingBox())!));
        for (const [i, a] of boxes.entries()) {
          expect(a.x).toBeGreaterThanOrEqual(0);
          expect(a.x + a.width).toBeLessThanOrEqual(width);
          for (const b of boxes.slice(i + 1)) expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y + 1 || b.y + b.height <= a.y + 1, `${path} ${JSON.stringify([a, b])}`).toBe(true);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      }
      await page.close();
    }
  }, 60_000);

  it.each([320, 1366])('at %i px every page has Log in, a fan\'s name menu that opens in full, or an admin\'s two buttons', async (width) => {
    for (const path of ['/', '/card', '/predict', '/chat', '/ask', '/matches', '/summary', '/admin']) {
      const guest = await open(path, null, width);
      await guest.getByRole('link', { name: 'Log in', exact: true }).first().waitFor();
      await guest.close();
      const page = await open(path, fan, width);
      await page.locator('button[aria-haspopup="menu"]').click();
      const item = page.getByRole('menuitem', { name: 'Log out' });
      await item.click({ trial: true }); // fails if anything covers it
      const box = (await item.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      await page.close();
      const boss = await open(path, admin, width);
      for (const button of [boss.getByRole('link', { name: 'Controls', exact: true }), boss.getByRole('button', { name: 'Log out', exact: true })]) {
        await button.click({ trial: true });
        const at = (await button.boundingBox())!;
        expect(at.x).toBeGreaterThanOrEqual(0);
        expect(at.x + at.width).toBeLessThanOrEqual(width);
      }
      expect(await boss.locator('button[aria-haspopup="menu"]').count()).toBe(0);
      expect(await boss.getByText('Boss', { exact: true }).and(boss.locator('header *')).count()).toBe(0);
      expect(await boss.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await boss.getByRole('button', { name: 'Log out', exact: true }).click();
      await boss.getByRole('link', { name: 'Log in', exact: true }).first().waitFor();
      expect(await boss.evaluate(() => localStorage.getItem('krikbuzz:auth'))).toBeNull();
      await boss.close();
    }
  }, 60_000);

  it('after logging in, an admin lands on Admin, unless another page sent them; a fan goes back', async () => {
    async function logIn(page: Page, email: string) {
      await page.getByRole('tab', { name: 'Log in' }).click();
      await page.getByLabel('Email').fill(email);
      await page.getByLabel('Password').fill('password1');
      await page.locator('form button[type="submit"]').click();
    }
    const cases: [string, string, string | null, string][] = [
      ['boss@example.com', '/login', null, '/admin'],
      ['boss@example.com', '/', 'Log in', '/admin'],
      ['boss@example.com', '/matches', 'Log in', '/admin'],
      ['boss@example.com', '/chat', 'Log in to chat', '/chat'],
      ['fan@example.com', '/login', null, '/'],
      ['fan@example.com', '/matches', 'Log in', '/matches'],
      ['fan@example.com', '/chat', 'Log in to chat', '/chat'],
    ];
    for (const [email, start, link, end] of cases) {
      const page = await open(start, null);
      if (link) await page.getByRole('link', { name: link, exact: true }).click();
      await logIn(page, email);
      await page.waitForURL(`${base}${end}`, { timeout: 5_000 });
      await page.close();
    }
  }, 60_000);

  it('the matches list shows the score and opens the match', async () => {
    const page = await open('/matches', null);
    await page.getByRole('heading', { name: 'Jaipur v Kochi Tides' }).waitFor();
    await page.getByRole('navigation').getByRole('link', { name: 'Predict' }).waitFor(); // the phone menu is here too
    const { score } = (await app.inject('/api/matches')).json().matches[0];
    await page.getByText(`${score.runs}/${score.wickets}`, { exact: true }).waitFor();
    await page.getByText('Open match centre').click();
    await page.getByRole('log', { name: 'Ball by ball' }).waitFor();
    await page.getByRole('link', { name: 'Matches' }).click();
    await page.getByRole('heading', { name: 'Matches', exact: true }).waitFor();
    await page.close();
  }, 30_000);

  it('on a laptop: tabs in the top bar, a score that stays, and filters, chat and the top 5 on Live', async () => {
    while (!(await db.select().from(balls)).some((b) => b.batterRuns === 4 || b.batterRuns === 6)) await bowlNextBall({ db, hub, matchId: MATCH, config });
    const saved = await db.select().from(balls);
    const page = await open('/', fan, 1366);
    const score = page.getByRole('region', { name: 'Score', exact: true });
    const log = page.getByRole('log', { name: 'Ball by ball' });
    await page.getByRole('button', { name: 'Boundaries' }).click();
    await expect.poll(() => log.locator('article').count()).toBe(saved.filter((b) => b.batterRuns >= 4).length);
    await page.getByRole('button', { name: 'Wickets' }).click();
    await expect.poll(() => log.locator('article').count()).toBe(saved.filter((b) => b.isWicket).length);
    await page.getByRole('button', { name: 'All', exact: true }).click();
    await expect.poll(() => log.locator('article').count()).toBe(saved.length);
    await page.getByRole('region', { name: 'Leaderboard' }).waitFor();
    await page.getByRole('region', { name: 'Fan chat' }).getByText('third').waitFor();
    await page.getByPlaceholder('Say something').fill('from the laptop');
    await page.getByRole('button', { name: 'Send' }).click();
    await page.getByRole('log', { name: 'Messages' }).getByText('from the laptop').waitFor();

    const tabs = page.getByRole('navigation');
    for (const [tab, path] of [['Scorecard', '/card'], ['Predict', '/predict'], ['Chat', '/chat'], ['Ask', '/ask'], ['Matches', '/matches'], ['Live', '/']] as const) {
      await tabs.getByRole('link', { name: tab, exact: true }).click();
      await page.waitForURL(`${base}${path}`);
      await page.getByRole('button', { name: 'Fan', exact: true }).waitFor();
      if (path !== '/matches') await score.getByText(/^\d+\/\d+$/).first().waitFor();
    }
    await page.close();
  }, 30_000);

  it.each([390, 1366])('at %i px no page ever has more than one WebSocket open', async (width) => {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    await page.addInitScript((auth) => localStorage.setItem('krikbuzz:auth', JSON.stringify(auth)), admin);
    let now = 0;
    let most = 0;
    page.on('websocket', (ws) => {
      if (!ws.url().includes('/ws?')) return; // not Vite's own
      most = Math.max(most, ++now);
      ws.on('close', () => now--);
    });
    for (const path of ['/', '/card', '/predict', '/chat', '/ask', '/matches', '/summary', '/admin']) {
      [now, most] = [0, 0];
      await page.goto(`${base}${path}`, { waitUntil: 'load' });
      await expect.poll(() => now, { timeout: 5_000 }).toBe(1);
      await page.waitForTimeout(400);
      expect([path, most]).toEqual([path, 1]);
    }
    await page.close();
  }, 40_000);

  it.each([[360, 640], [320, 568]])('at %i x %i everything on Live can be reached by scrolling, and the tabs stay', async (width, height) => {
    for (const as of [fan, admin]) {
      const page = await open('/', as, width);
      await page.setViewportSize({ width, height });
      const log = page.getByRole('log', { name: 'Ball by ball' });
      const reach = async (target: ReturnType<typeof page.locator>) => {
        for (let i = 0; i < 12 && !(await canTap(target)); i++) await scrollDown(page, 'wheel', 80);
        expect(await canTap(target)).toBe(true);
        expect(await canTap(page.getByRole('navigation').getByRole('link', { name: 'Ask' }))).toBe(true);
      };
      await log.waitFor();
      const choose = page.getByRole('button', { name: 'Choose a range' });
      await reach(choose);
      await choose.evaluate((el) => (el as HTMLElement).click()); // Playwright's click may scroll
      await reach(page.getByRole('button', { name: '11+' }));
      await page.mouse.move(width / 2, 200);
      await page.mouse.wheel(0, 2000);
      await page.waitForTimeout(150);
      const [list, tabs] = [(await log.boundingBox())!, (await page.getByRole('navigation').boundingBox())!];
      expect(list.height).toBeGreaterThanOrEqual(180);
      expect(list.y + list.height).toBeLessThanOrEqual(tabs.y + 1);
      expect(tabs.y + tabs.height).toBe(height);
      await page.close();
    }
  }, 30_000);

  it.each([320, 360, 393, 412, 768])('at %i px pages fill the width, and the tabs stay above the gesture bar with their background behind it', async (width) => {
    const page = await open('/', admin, width);
    const cdp = await page.context().newCDPSession(page);
    // No bar, Android phones, and an iPhone from its Home Screen.
    const insets = width === 393 ? [[0, 0], [0, 24], [0, 48], [47, 34]] : [[0, 48], [47, 34]];
    for (const [top, bottom] of insets as [number, number][]) {
      await cdp.send('Emulation.setSafeAreaInsetsOverride' as never, { insets: { top, bottom, left: 0, right: 0 } } as never);
      for (const path of ['/', '/card', '/predict', '/chat', '/ask', '/matches', '/summary', '/admin', '/login']) {
        await page.goto(`${base}${path}`, { waitUntil: 'load' });
        await page.locator('h1, header p').first().waitFor();
        if (path === '/chat') await page.getByPlaceholder('Say something').waitFor();
        const at = await page.evaluate(() => {
          const box = (el: Element | Range | null | undefined) => el && (({ left, right, top, bottom }) => ({ left, right, top, bottom }))(el.getBoundingClientRect());
          const words = document.querySelector('main p, main h2, main label, [role="log"] p');
          const range = document.createRange(); // the words, without their padding
          if (words) range.selectNodeContents(words);
          return { frame: box(document.querySelector('#root > *'))!, tabs: box(document.querySelector('nav')), tab: box(document.querySelector('nav a')), words: words && box(range), wide: document.documentElement.scrollWidth, height: window.innerHeight };
        });
        expect([path, at.frame.left, at.frame.right, at.wide]).toEqual([path, 0, width, width]);
        expect(at.frame.top).toBe(top);
        expect(at.frame.bottom).toBeGreaterThanOrEqual(at.height);
        if (at.tabs) expect([path, at.tabs.bottom, at.tabs.top, at.tab!.bottom]).toEqual([path, at.height, at.height - 66 - Math.min(bottom, 18), at.height - Math.min(bottom, 18)]);
        if (at.words && width === 768) expect(at.words.right - at.words.left).toBeLessThanOrEqual(640);
      }
    }
    await page.close();
  }, 60_000);

  it('puts Predict beside the balls on a laptop, above them on a phone, and nothing sticks out sideways', async () => {
    for (const [width, beside] of [[1366, true], [390, false]] as const) {
      const page = await open('/', null, width);
      const widget = (await page.getByRole('region', { name: 'Predict the next over' }).boundingBox())!;
      const log = (await page.getByRole('log', { name: 'Ball by ball' }).boundingBox())!;
      expect(widget.x > log.x + log.width - 1).toBe(beside);
      if (!beside) expect(log.y).toBeGreaterThanOrEqual(widget.y + widget.height);
      for (const path of ['/', '/matches', '/card', '/predict', '/chat', '/ask', '/summary', '/login']) {
        await page.goto(`${base}${path}`, { waitUntil: 'load' });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      }
      await page.close();
    }
  }, 60_000);
});
