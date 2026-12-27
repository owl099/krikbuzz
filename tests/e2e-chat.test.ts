import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { createServer as createViteServer, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';
import { chromium, type Browser } from 'playwright';
import { buildApp } from '../src/server/app.js';
import { WsHub } from '../src/server/ws/hub.js';
import { balls, chat, users } from '../src/server/db/schema.js';
import { toBallMessage, type BallRow } from '../src/shared/types.js';
import { bowlNextBall, ensureMatchRow } from '../src/server/simulator/bowl.js';
import { JAIPUR, KOCHI } from '../src/shared/roster.js';
import { getTestDb, truncateAll } from './setup/db.js';
import { fakeSafariKeyboard, keyboardLeaves, PHONE_HEIGHT } from './setup/keyboard.js';

const MATCH = 'demo';
const config = { oversLimit: 20, teamA: JAIPUR, teamB: KOCHI };
const FOUR = 0.94; // what decideOutcome makes of a constant random()

describe('Chat screen, with a real browser', () => {
  const { db, close } = getTestDb();
  let hub: WsHub;
  let app: FastifyInstance;
  let vite: ViteDevServer;
  let browser: Browser;
  let base: string;

  beforeAll(async () => {
    hub = new WsHub(
      async (matchId, since) =>
        (await db.select().from(balls).where(and(eq(balls.matchId, matchId), gt(balls.seq, since))).orderBy(asc(balls.seq))).map((row) =>
          toBallMessage(row as unknown as BallRow),
        ),
      async (matchId) => {
        const [row] = await db.select({ max: sql<number>`coalesce(max(${balls.seq}), 0)::int` }).from(balls).where(eq(balls.matchId, matchId));
        return row?.max ?? 0;
      },
    );
    app = await buildApp({ db, hub, jwtSecret: 'e2e-secret', matchConfigs: new Map([[MATCH, config]]) });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const port = (app.server.address() as { port: number }).port;
    vite = await createViteServer({
      root: fileURLToPath(new URL('../src/web', import.meta.url)),
      cacheDir: fileURLToPath(new URL('../node_modules/.vite-e2e-chat', import.meta.url)),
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

  async function bowl(outcome: number) {
    const random = vi.spyOn(Math, 'random').mockReturnValue(outcome);
    try {
      await bowlNextBall({ db, hub, matchId: MATCH, config });
    } finally {
      random.mockRestore();
    }
  }
  async function signup(name: string) {
    const res = await app.inject({ method: 'POST', url: '/api/auth/signup', payload: { name, email: `${name}@e2e.test`, password: 'hunter22' } });
    return res.json() as { token: string; user: { id: string } };
  }
  const say = (auth: { token: string }, text: string) =>
    app.inject({ method: 'POST', url: `/api/matches/${MATCH}/chat`, headers: { authorization: `Bearer ${auth.token}` }, payload: { text } });

  async function open(auth?: unknown) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    if (auth) await context.addInitScript((a) => localStorage.setItem('krikbuzz:auth', JSON.stringify(a)), auth);
    const page = await context.newPage();
    const errors: string[] = [];
    let sockets = 0;
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('websocket', (ws) => ws.url().includes('/ws?') && sockets++);
    await page.goto(`${base}/chat`, { waitUntil: 'domcontentloaded' });
    await vi.waitFor(() => expect(hub.subscriberCount(MATCH)).toBeGreaterThan(0), 8_000);
    return { page, errors, sockets: () => sockets, done: () => context.close() };
  }

  it('a guest reads messages and markers live, and logging in brings them back to chat', async () => {
    const asha = await signup('Asha');
    await say(asha, 'Early start today');
    const { page, errors, done } = await open();
    await page.getByText('Early start today').waitFor();
    await bowl(FOUR);
    await page.getByText(/0\.1 \w+, FOUR$/).waitFor();
    await say(asha, 'What a shot');
    await page.getByText('What a shot').waitFor();
    expect(await page.getByPlaceholder('Say something').count()).toBe(0);

    await page.getByRole('link', { name: 'Log in to chat' }).click();
    await page.getByRole('tab', { name: 'Log in' }).click();
    await page.getByLabel('Email').fill('Asha@e2e.test');
    await page.getByLabel('Password').fill('hunter22');
    await page.locator('form button[type=submit]').click();
    await page.getByPlaceholder('Say something').waitFor();
    expect(new URL(page.url()).pathname).toBe('/chat');
    expect(errors).toEqual([]);
    await done();
  });

  it('a double tap posts once; a refused message says so and stays in the box', async () => {
    const { page, errors, done } = await open(await signup('Meera'));
    let posts = 0;
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/api/matches/demo/chat', async (route) => {
      if (route.request().method() === 'POST' && ++posts === 1) await held;
      await route.continue();
    });
    const box = page.getByPlaceholder('Say something');
    const send = page.getByRole('button', { name: 'Send' });
    await box.fill('still our game');
    // Both before React can redraw the button.
    await page.evaluate("for (let i = 0; i < 2; i++) document.querySelector('form').requestSubmit()");
    await vi.waitFor(async () => expect(await send.isDisabled()).toBe(true));
    release();
    await page.getByRole('log').getByText('still our game').waitFor();
    await vi.waitFor(async () => expect(await box.inputValue()).toBe(''));
    expect(posts).toBe(1);
    expect(await page.getByRole('log').getByText('still our game').count()).toBe(1); // reply and broadcast, shown once

    await box.fill('Kurup you are useless, get lost');
    await send.click();
    await page.getByRole('alert').getByText('Not sent. This reads as abuse. Go after the shot, not the player.').waitFor();
    expect(await box.inputValue()).toBe('Kurup you are useless, get lost');

    for (const text of ['two', 'three', 'four']) {
      await box.fill(text);
      await send.click();
      await vi.waitFor(async () => expect(await box.inputValue()).toBe(''));
    }
    await box.fill('one too many');
    await send.click();
    await page.getByText('Up to 5 messages every 10 seconds. Wait a moment.').waitFor();
    expect(await box.inputValue()).toBe('one too many');
    expect(errors).toEqual([]);
    await done();
  });

  it('messages an admin deletes disappear from an open screen', async () => {
    const [asha, ravi] = [await signup('Asha'), await signup('Ravi')];
    const first = (await say(asha, 'delete just this')).json();
    await say(asha, 'then all of mine');
    await say(ravi, 'keep this one');
    await signup('Boss');
    await db.update(users).set({ role: 'admin' }).where(eq(users.name, 'Boss'));
    const boss = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'boss@e2e.test', password: 'hunter22' } })).json();
    const del = (path: string) => app.inject({ method: 'DELETE', url: `/api/matches/${MATCH}/chat${path}`, headers: { authorization: `Bearer ${boss.token}` } });

    const { page, done } = await open();
    await page.getByText('delete just this').waitFor();
    await del(`/${first.id}`);
    await page.getByText('delete just this').waitFor({ state: 'detached' });
    expect(await page.getByText('then all of mine').count()).toBe(1);
    await del(`?userId=${first.userId}`);
    await page.getByText('then all of mine').waitFor({ state: 'detached' });
    expect(await page.getByText('keep this one').count()).toBe(1);
    await done();
  });

  it.each([['Android', 390], ['Android', 320], ['iPhone', 390], ['iPhone', 320]] as const)('%s keyboard at %i px: the box and the newest message both show, and it all comes back after', async (phone, width) => {
    const [meera, asha] = [await signup('Meera'), await signup('Asha')];
    await db.insert(chat).values(Array.from({ length: 25 }, (_, i) => ({ matchId: MATCH, userId: (i % 3 ? asha : meera).user.id, text: `message ${i + 1}`, createdAt: new Date(Date.now() - 60_000 + i) })));
    await bowl(FOUR);
    const context = await browser.newContext({ viewport: { width, height: PHONE_HEIGHT } });
    await context.addInitScript((a) => localStorage.setItem('krikbuzz:auth', JSON.stringify(a)), meera);
    if (phone === 'iPhone') await context.addInitScript(fakeSafariKeyboard);
    const page = await context.newPage();
    await page.goto(`${base}/chat`, { waitUntil: 'domcontentloaded' });
    const box = page.getByPlaceholder('Say something');
    const list = page.getByRole('log', { name: 'Messages' });
    const tabs = page.getByRole('navigation');
    const fromEnd = () => list.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
    const isTyping = () => box.evaluate((el) => el === document.activeElement);
    const fits = async (text: string, top: number, bottom: number) => {
      const [message, input, header] = [await list.getByText(text, { exact: true }).boundingBox(), await box.boundingBox(), await page.locator('header').boundingBox()];
      expect(header!.y).toBeCloseTo(top, 0);
      expect(header!.height).toBeLessThan(60);
      expect(message!.y).toBeGreaterThanOrEqual(header!.y + header!.height);
      expect(message!.y + message!.height).toBeLessThanOrEqual(input!.y);
      expect(input!.y + input!.height).toBeLessThanOrEqual(bottom);
      expect(input!.y + input!.height).toBeGreaterThan(bottom - 20);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && window.scrollY === 0)).toBe(true);
    };
    await list.getByText('message 25', { exact: true }).waitFor();
    const usualHeader = (await page.locator('header').boundingBox())!.height;

    await box.click();
    await tabs.waitFor(); // a real keyboard and no on-screen one: nothing changes
    const top = await keyboardLeaves(page, phone, 400);
    await tabs.waitFor({ state: 'detached' });
    await expect.poll(fromEnd).toBeLessThan(2);
    await fits('message 25', top, top + 400);

    // Sending keeps the keyboard, and shows the new message, even after reading further up.
    await list.evaluate((el) => (el.scrollTop = 100));
    await page.waitForTimeout(100);
    await box.fill('sent while typing');
    await page.getByRole('button', { name: 'Send' }).click();
    await list.getByText('sent while typing').waitFor();
    await expect.poll(fromEnd).toBeLessThan(2);
    await fits('sent while typing', top, top + 400);
    expect(await isTyping()).toBe(true);

    // Reading further up: the keyboard changing size and a new message leave the fan where they are.
    await list.evaluate((el) => (el.scrollTop = 100));
    await page.waitForTimeout(100);
    await keyboardLeaves(page, phone, 360);
    await say(meera, 'while reading');
    await list.getByText('while reading').waitFor();
    expect(await list.evaluate((el) => el.scrollTop)).toBe(100);

    // Android's back button closes the keyboard but leaves the box focused.
    await list.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await keyboardLeaves(page, phone, null);
    await tabs.waitFor();
    expect((await page.locator('header').boundingBox())!.height).toBe(usualHeader);
    expect((await tabs.boundingBox())!.y + 66).toBe(PHONE_HEIGHT);
    await expect.poll(fromEnd).toBeLessThan(2);

    // Tapping elsewhere closes it too, even if the browser is slow to say the space is back.
    await keyboardLeaves(page, phone, 400);
    await tabs.waitFor({ state: 'detached' });
    await box.evaluate((el) => (el as HTMLInputElement).blur());
    await tabs.waitFor();

    // The viewport tag asks for a shorter page here, and only here.
    const tag = () => page.locator('meta[name="viewport"]').getAttribute('content');
    expect(await tag()).toBe('width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content');
    await keyboardLeaves(page, phone, null);
    await tabs.getByRole('link', { name: 'Card' }).click();
    await expect.poll(tag).toBe('width=device-width, initial-scale=1, viewport-fit=cover');
    await context.close();
  }, 30_000);

  it('reconnects after 10 seconds without a ball, even while chat keeps arriving', async () => {
    const fans = [await signup('A'), await signup('B')];
    const { page, sockets, done } = await open();
    await bowl(FOUR);
    await page.getByText(/FOUR$/).waitFor();
    const before = sockets(); // React's dev build mounts twice, so this isn't always 1
    const start = Date.now();
    for (let i = 0; sockets() === before && Date.now() - start < 16_000; i++) {
      await say(fans[i % 2]!, `still here ${i}`);
      await new Promise((resolve) => setTimeout(resolve, 1_500));
    }
    expect(sockets()).toBe(before + 1);
    await page.getByText('still here 5').waitFor(); // and nothing said meanwhile is lost
    await done();
  }, 30_000);
});
