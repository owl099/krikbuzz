import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { createServer as createViteServer, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { generateVAPIDKeys } from 'web-push';
import { buildApp } from '../src/server/app.js';
import { balls, matches, pushSubscriptions } from '../src/server/db/schema.js';
import { bowlNextBall, ensureMatchRow } from '../src/server/simulator/bowl.js';
import { WsHub } from '../src/server/ws/hub.js';
import { JAIPUR, KOCHI } from '../src/shared/roster.js';
import { toBallMessage, type BallRow } from '../src/shared/types.js';
import { getTestDb, truncateAll } from './setup/db.js';

const MATCH = 'demo';
const config = { oversLimit: 20, teamA: JAIPUR, teamB: KOCHI };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const publicDir = fileURLToPath(new URL('../src/web/public/', import.meta.url));

/**
 * The browser's sign-up with its push service, which needs the internet, is
 * replaced; everything else (service worker, permission, notifications) is real.
 */
function fakePushService(answer: 'granted' | 'denied' | 'default' | 'refused') {
  const w = window as any;
  w.asked = 0;
  if (answer !== 'granted') {
    let permission: string = answer === 'refused' ? 'granted' : 'default';
    Object.defineProperty(Notification, 'permission', { get: () => permission });
    Notification.requestPermission = async () => {
      w.asked++;
      if (answer === 'denied') permission = 'denied';
      return answer === 'refused' ? 'granted' : answer;
    };
  } else {
    Notification.requestPermission = async () => (w.asked++, 'granted');
  }
  const make = (key: string) => {
    const toBytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)).buffer;
    const endpoint = 'https://fcm.googleapis.com/fcm/send/e2e';
    return {
      endpoint,
      options: { applicationServerKey: toBytes(key) },
      toJSON: () => ({ endpoint, keys: { p256dh: key, auth: 'BwcHBwcHBwcHBwcHBwcHBw' } }),
      unsubscribe: async () => (localStorage.removeItem('fake-push'), true),
    };
  };
  PushManager.prototype.getSubscription = async () => {
    const key = localStorage.getItem('fake-push');
    return (key ? make(key) : null) as any;
  };
  PushManager.prototype.subscribe = async (options) => {
    if (answer === 'refused') throw new DOMException('Registration failed - push service error', 'AbortError');
    if (options?.userVisibleOnly !== true) throw new Error('userVisibleOnly is required');
    localStorage.setItem('fake-push', options.applicationServerKey as string);
    return make(options.applicationServerKey as string) as any;
  };
}

describe('alerts, with a real browser', () => {
  const { db, close } = getTestDb();
  const keys = generateVAPIDKeys();
  let hub: WsHub;
  const apps: FastifyInstance[] = [];
  const vites: ViteDevServer[] = [];
  let browser: Browser;
  let base: string;
  let baseWithoutKeys: string;
  let fan: { token: string; user: object };

  async function serve(pushPublicKey: string | null, name: string): Promise<string> {
    const app = await buildApp({ db, hub, jwtSecret: 'e2e-secret', pushPublicKey });
    await app.listen({ port: 0, host: '127.0.0.1' });
    apps.push(app);
    const api = `127.0.0.1:${(app.server.address() as { port: number }).port}`;
    const vite = await createViteServer({
      root: fileURLToPath(new URL('../src/web', import.meta.url)),
      cacheDir: fileURLToPath(new URL(`../node_modules/.vite-e2e-alerts-${name}`, import.meta.url)),
      logLevel: 'error',
      plugins: [react()],
      server: { host: '127.0.0.1', port: 0, proxy: { '/api': `http://${api}`, '/ws': { target: `ws://${api}`, ws: true } } },
    });
    await vite.listen();
    vites.push(vite);
    return `http://127.0.0.1:${(vite.httpServer!.address() as { port: number }).port}`;
  }
  beforeAll(async () => {
    hub = new WsHub(
      async (matchId, since) => (await db.select().from(balls).where(and(eq(balls.matchId, matchId), gt(balls.seq, since))).orderBy(asc(balls.seq))).map((row) => toBallMessage(row as unknown as BallRow)),
      async (matchId) => (await db.select({ max: sql<number>`coalesce(max(${balls.seq}), 0)::int` }).from(balls).where(eq(balls.matchId, matchId)))[0]?.max ?? 0,
    );
    [base, baseWithoutKeys] = [await serve(keys.publicKey, 'on'), await serve(null, 'off')];
    // The full browser: the small one tests use otherwise always says notifications are blocked.
    browser = await chromium.launch({ channel: 'chromium' });
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
    await Promise.all(vites.map((v) => v.close()));
    await Promise.all(apps.map((a) => a.close()));
    await close();
  });
  beforeEach(async () => {
    await truncateAll(db);
    await ensureMatchRow(db, MATCH, config);
    await bowl(3);
    fan = (await apps[0]!.inject({ method: 'POST', url: '/api/auth/signup', payload: { email: 'fan@example.com', password: 'password1', name: 'Fan' } })).json();
  });

  async function bowl(n: number) {
    for (let i = 0; i < n; i++) await bowlNextBall({ db, hub, matchId: MATCH, config });
  }
  async function open(opts: { answer?: Parameters<typeof fakePushService>[0]; guest?: boolean; admin?: boolean; width?: number; userAgent?: string; at?: string; init?: () => void } = {}): Promise<{ page: Page; context: BrowserContext }> {
    const context = await browser.newContext({ viewport: { width: opts.width ?? 390, height: 800 }, userAgent: opts.userAgent });
    if ((opts.answer ?? 'granted') === 'granted') await context.grantPermissions(['notifications'], { origin: base });
    await context.addInitScript(fakePushService, opts.answer ?? 'granted');
    if (opts.init) await context.addInitScript(opts.init);
    // Only once, so logging out in the test isn't undone by a reload.
    if (!opts.guest) await context.addInitScript((auth) => sessionStorage.getItem('set') ?? (sessionStorage.setItem('set', '1'), localStorage.setItem('krikbuzz:auth', JSON.stringify(auth))), opts.admin ? { ...fan, user: { ...fan.user, role: 'admin' } } : fan);
    const page = await context.newPage();
    page.setDefaultTimeout(8_000);
    await page.goto(opts.at ?? base, { waitUntil: 'domcontentloaded' });
    await page.locator('header h1').waitFor();
    return { page, context };
  }
  const alertMe = (page: Page) => page.getByRole('button', { name: 'Alert me' });
  const alertsOn = (page: Page) => page.getByRole('button', { name: 'Alerts on' });
  const saved = () => db.select().from(pushSubscriptions);

  it('asks only after the tap, remembers the choices, and can be turned off', async () => {
    const { page, context } = await open();
    await alertMe(page).waitFor();
    expect(await page.evaluate(async () => [(window as any).asked, (await navigator.serviceWorker.getRegistrations()).length])).toEqual([0, 0]);
    await alertMe(page).click();
    expect(await page.getByLabel('Wickets').isChecked()).toBe(true);
    expect(await page.getByLabel('Sixes').isChecked()).toBe(false);
    expect(await page.evaluate(() => (window as any).asked)).toBe(0);
    await page.getByLabel('Wickets').uncheck();
    expect(await page.getByRole('button', { name: 'Turn on alerts' }).isDisabled()).toBe(true);
    await page.getByLabel('Wickets').check();
    await page.getByRole('button', { name: 'Turn on alerts' }).click();
    await alertsOn(page).waitFor();
    expect(await page.evaluate(() => (window as any).asked)).toBe(1);
    expect(await saved()).toMatchObject([{ wickets: true, sixes: false, round: 0 }]);

    await page.reload();
    await alertsOn(page).click();
    await page.getByLabel('Sixes').check();
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    expect(await saved()).toMatchObject([{ wickets: true, sixes: true }]);
    await alertsOn(page).click();
    expect(await page.getByLabel('Sixes').isChecked()).toBe(true);
    await page.getByRole('button', { name: 'Turn off alerts' }).click();
    await alertMe(page).waitFor();
    expect(await saved()).toHaveLength(0);
    expect(await page.evaluate(() => localStorage.getItem('fake-push'))).toBeNull();
    await context.close();
  }, 45_000);

  it('go back to "Alert me" when the next match starts', async () => {
    const { page, context } = await open();
    await alertMe(page).click();
    await page.getByRole('button', { name: 'Turn on alerts' }).click();
    await alertsOn(page).waitFor();
    await db.update(matches).set({ round: 1, innings: 1, target: null }).where(eq(matches.id, MATCH));
    await bowl(1);
    await alertMe(page).waitFor({ timeout: 5_000 });
    await page.reload();
    await alertMe(page).waitFor();
    await context.close();
  }, 30_000);

  it.each(['fan', 'admin'])('stop on this browser when the %s logs out', async (who) => {
    const { page, context } = await open({ admin: who === 'admin' });
    await alertMe(page).click();
    await page.getByRole('button', { name: 'Turn on alerts' }).click();
    await alertsOn(page).waitFor();
    if (who === 'fan') await page.getByRole('button', { name: 'Fan', exact: true }).click();
    await page.getByRole(who === 'fan' ? 'menuitem' : 'button', { name: 'Log out' }).click();
    await page.getByRole('link', { name: 'Log in' }).waitFor();
    expect(await alertMe(page).count()).toBe(0);
    await expect.poll(saved).toHaveLength(0);
    expect(await page.evaluate(() => localStorage.getItem('fake-push'))).toBeNull();
    await context.close();
  }, 30_000);

  it('says so when notifications are blocked, not allowed yet, or the push service is down', async () => {
    for (const [answer, text] of [['denied', 'Notifications are blocked for this site'], ['default', 'Alerts need your permission'], ['refused', 'Your browser couldn’t sign up with its alert service']] as const) {
      const { page, context } = await open({ answer });
      await alertMe(page).click();
      await page.getByRole('button', { name: 'Turn on alerts' }).click();
      await page.getByRole('alert').filter({ hasText: text }).waitFor({ timeout: 5_000 });
      expect(await page.getByRole('button', { name: 'Turn on alerts' }).count()).toBe(answer === 'denied' ? 0 : 1);
      expect(await saved()).toHaveLength(0);
      await context.close();
    }
  }, 45_000);

  it('names the step that failed, with a code, and never shows the push address, keys or token', async () => {
    const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36';
    const secret = 'https://fcm.googleapis.com/fcm/send/e2e';
    const cases: [string, string, string, (page: Page) => Promise<unknown>][] = [
      ['SW', 'SW-SecurityError', 'Couldn’t start the background script', (page) => page.evaluate((s) => void (ServiceWorkerContainer.prototype.register = async () => Promise.reject(new DOMException(s, 'SecurityError'))), secret)],
      ['PUSH', 'PUSH-AbortError', 'Your browser couldn’t sign up', (page) => page.evaluate((s) => void (PushManager.prototype.subscribe = async () => ((window as any).tries = ((window as any).tries ?? 0) + 1, Promise.reject(new DOMException(s, 'AbortError')))), secret)],
      ['SAVE', 'SAVE-500', 'we couldn’t save your alerts on our server', (page) => page.route('**/api/matches/*/alerts', (r) => r.fulfill({ status: 500, json: { error: secret } }))],
      ['SAVE', 'SAVE-TypeError', 'we couldn’t save your alerts on our server', (page) => page.route('**/api/matches/*/alerts', (r) => r.abort())],
      ['SAVE', 'SAVE-409', 'Alerts are already on for 5', (page) => page.route('**/api/matches/*/alerts', (r) => r.fulfill({ status: 409, json: { error: 'Alerts are already on for 5 of your devices. Turn one off first.' } }))],
    ];
    for (const [step, code, text, breakIt] of cases) {
      const { page, context } = await open({ width: 320, userAgent: ANDROID });
      await breakIt(page);
      await alertMe(page).click();
      await page.getByRole('button', { name: 'Turn on alerts' }).click();
      await page.getByRole('alert').filter({ hasText: text }).waitFor();
      const dialog = page.getByRole('dialog');
      const words = await dialog.innerText();
      expect(words).toContain(`Code: ${code}`);
      for (const tip of ['mobile data', 'Private DNS', 'VPN', 'ad blocker', 'Update Chrome and Google Play services']) expect(words.includes(tip)).toBe(step === 'PUSH');
      for (const hidden of ['fcm', 'http', 'BwcH', keys.publicKey, fan.token]) expect(words).not.toContain(hidden);
      if (step === 'PUSH') expect(await page.evaluate(() => (window as any).tries)).toBe(2);
      expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      expect(await page.getByRole('button', { name: 'Turn on alerts' }).isEnabled()).toBe(true);
      expect(await saved()).toHaveLength(0);
      await context.close();
    }
  }, 60_000);

  it('if the browser’s sign-up fails once, removes the old one and tries again by itself', async () => {
    const { page, context } = await open();
    await page.evaluate(() => {
      const w = window as any;
      const [real, find] = [PushManager.prototype.subscribe, PushManager.prototype.getSubscription];
      w.steps = [];
      // What Chrome can leave behind: a sign-up that only shows once a new one has failed.
      PushManager.prototype.subscribe = async function () {
        w.steps.push('fails');
        PushManager.prototype.getSubscription = async () => ({ unsubscribe: async () => (w.steps.push('old removed'), (PushManager.prototype.getSubscription = find), true) }) as any;
        PushManager.prototype.subscribe = function (options) {
          w.steps.push('again');
          return real.call(this, options);
        };
        throw new DOMException('Registration failed - push service error', 'AbortError');
      };
    });
    await alertMe(page).click();
    await page.getByRole('button', { name: 'Turn on alerts' }).click();
    await alertsOn(page).waitFor();
    expect(await page.evaluate(() => (window as any).steps)).toEqual(['fails', 'old removed', 'again']);
    expect(await saved()).toHaveLength(1);
    await context.close();
  }, 30_000);

  it('stops waiting after 10 seconds and offers Try again; the first try then can’t undo the second', async () => {
    const { page, context } = await open();
    await page.evaluate(() => {
      const w = window as any;
      const real = PushManager.prototype.subscribe;
      // The first try hangs until the test lets it go.
      PushManager.prototype.subscribe = function (options) {
        PushManager.prototype.subscribe = real;
        return new Promise((resolve) => (w.letGo = () => resolve(real.call(this, options))));
      };
    });
    await alertMe(page).click();
    await page.getByRole('button', { name: 'Turn on alerts' }).click();
    await page.getByRole('button', { name: 'One moment…' }).waitFor();
    await page.getByRole('alert').filter({ hasText: 'This is taking too long' }).waitFor({ timeout: 12_000 });
    expect(await page.getByText('One moment…').count()).toBe(0);
    await page.getByLabel('Sixes').check();
    await page.getByRole('button', { name: 'Try again' }).click();
    await alertsOn(page).waitFor();
    await page.evaluate(() => (window as any).letGo());
    await page.waitForTimeout(500);
    expect(await saved()).toMatchObject([{ wickets: true, sixes: true }]);
    await context.close();
  }, 45_000);

  it('shows iPhone users how to add the app, and others that their browser can’t', async () => {
    const noPush = () => {
      delete (window as any).PushManager;
    };
    const iphone = await open({ userAgent: IPHONE, init: noPush });
    await alertMe(iphone.page).click();
    await iphone.page.getByText('Choose “Add to Home Screen”, then “Add”.').waitFor();
    expect(await iphone.page.getByRole('button', { name: 'Turn on alerts' }).count()).toBe(0);
    await iphone.context.close();
    const old = await open({ init: noPush });
    await alertMe(old.page).click();
    await old.page.getByText('This browser can’t show alerts').waitFor();
    await old.context.close();
  }, 30_000);

  it('has no button for guests, or when the server has no keys', async () => {
    for (const opts of [{ guest: true }, { at: baseWithoutKeys }]) {
      const { page, context } = await open(opts);
      await page.waitForLoadState('networkidle').catch(() => {});
      await page.waitForTimeout(500);
      expect(await page.getByText(/Alert me|Alerts on/).count()).toBe(0);
      await context.close();
    }
  }, 30_000);

  it.each([320, 390, 1366])('fits at %i px, in both innings', async (width) => {
    const { page, context } = await open({ width });
    // The first innings' score sits beside the button from the second innings on.
    for (const secondInnings of [false, true]) {
      if (secondInnings) {
        while ((await db.select().from(matches))[0]!.innings === 1) await bowl(1);
        await bowl(1);
        await page.getByText(/chasing/).waitFor();
      }
      const box = (await alertMe(page).boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      for (const text of await page.locator('header span:visible').all()) {
        const b = (await text.boundingBox())!;
        expect(b.x + b.width <= box.x || b.x >= box.x + box.width || b.y + b.height <= box.y + 1 || b.y >= box.y + box.height - 1).toBe(true);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
    await alertMe(page).click();
    const dialog = (await page.getByRole('dialog').boundingBox())!;
    expect(dialog.x).toBeGreaterThanOrEqual(0);
    expect(dialog.x + dialog.width).toBeLessThanOrEqual(width);
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await context.close();
  }, 60_000);

  it('the service worker shows one alert at a time, never an older one, and caches nothing', async () => {
    const { page, context } = await open();
    await alertMe(page).click();
    await page.getByRole('button', { name: 'Turn on alerts' }).click();
    await alertsOn(page).waitFor();

    const cdp = await context.newCDPSession(page);
    const registration = new Promise<string>((resolve) => cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => registrations[0] && resolve(registrations[0].registrationId)));
    await cdp.send('ServiceWorker.enable');
    const registrationId = await registration;
    const push = (data: string) => cdp.send('ServiceWorker.deliverPushMessage', { origin: base, registrationId, data });
    const alert = (seq: number, title: string, body: string) => JSON.stringify({ title, body, tag: 'krikbuzz-demo', seq });
    const showing = () => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => `${n.title} ${n.body}`));

    await push(alert(10, 'WICKET!', 'R. Shah b Nambiar. Jaipur 52/2 (6.3)'));
    await expect.poll(showing).toEqual(['WICKET! R. Shah b Nambiar. Jaipur 52/2 (6.3)']);
    await push(alert(12, 'SIX!', 'A. Verma off Varma. Jaipur 58/2 (6.5)'));
    await expect.poll(showing).toEqual(['SIX! A. Verma off Varma. Jaipur 58/2 (6.5)']);
    await push(alert(11, 'WICKET!', 'late'));
    await page.waitForTimeout(500);
    expect(await showing()).toEqual(['SIX! A. Verma off Varma. Jaipur 58/2 (6.5)']);

    expect(await page.evaluate(() => caches.keys())).toEqual([]);
    expect(readFileSync(`${publicDir}sw.js`, 'utf8')).not.toMatch(/addEventListener\(\s*['"]fetch|caches\./);
    await context.close();
  }, 30_000);

  it('the manifest and its icons are there, at the sizes they claim', async () => {
    const page = await browser.newPage();
    await page.goto(`${base}/login`);
    const manifest = JSON.parse(readFileSync(`${publicDir}manifest.webmanifest`, 'utf8'));
    expect(manifest).toMatchObject({ start_url: '/', display: 'standalone' });
    const icons = [...manifest.icons, { src: await page.locator('link[rel="apple-touch-icon"]').getAttribute('href'), sizes: '180x180' }];
    for (const { src, sizes } of icons) {
      expect(existsSync(publicDir + src)).toBe(true);
      const size = await page.evaluate(async (url) => {
        const image = await createImageBitmap(await (await fetch(url)).blob());
        return `${image.width}x${image.height}`;
      }, src);
      expect(size).toBe(sizes);
    }
    await page.close();
  });
});
