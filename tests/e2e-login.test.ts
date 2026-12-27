import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { chromium, type Browser } from 'playwright';
import { createServer as createViteServer, type ViteDevServer } from 'vite';
import { canTap, scrollDown } from './setup/scroll.js';

const SIZES = [[390, 844], [412, 732], [390, 664], [360, 640], [320, 568], [390, 400]] as const;
/** The whole signup form fits these without scrolling. */
const FITS = 640;

describe('the login page on phones, scrolled only by wheel or finger', () => {
  let vite: ViteDevServer;
  let browser: Browser;
  let base: string;

  beforeAll(async () => {
    vite = await createViteServer({
      root: fileURLToPath(new URL('../src/web', import.meta.url)),
      cacheDir: fileURLToPath(new URL('../node_modules/.vite-e2e-login', import.meta.url)),
      logLevel: 'error',
      plugins: [react()],
      server: { host: '127.0.0.1', port: 0 },
    });
    await vite.listen();
    base = `http://127.0.0.1:${(vite.httpServer!.address() as { port: number }).port}`;
    browser = await chromium.launch();
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
    await vite?.close();
  });

  it.each(SIZES.flatMap(([width, height]) => (['wheel', 'finger'] as const).map((how) => [width, height, how] as const)))('at %i x %i by %s, every box and the button can be reached, also under an error', async (width, height, how) => {
    for (const mode of ['Sign up', 'Log in']) {
      const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true });
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      const sent: unknown[] = [];
      await page.route('**/api/auth/*', (r) => {
        sent.push(r.request().postDataJSON());
        return r.fulfill({ status: 409, json: { error: 'That did not work. Check what you typed, then try once more.' } });
      });
      await page.goto(`${base}/login`, { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);
      const button = page.locator('form button[type="submit"]');
      const top = () => page.evaluate(() => window.scrollY);
      const tap = async (target: typeof button) => {
        const box = (await target.boundingBox())!;
        await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      };
      async function reach(target: typeof button) {
        for (let i = 0; i < 12 && !(await canTap(target)); i++) await scrollDown(page, how, 80, cdp);
        expect(await canTap(target)).toBe(true);
      }
      await button.waitFor();
      const tab = page.getByRole('tab', { name: mode });
      await reach(tab);
      await tap(tab);
      if (height >= FITS) expect([await top(), await canTap(button)]).toEqual([0, true]);

      for (const label of mode === 'Sign up' ? ['Name', 'Email', 'Password'] : ['Email', 'Password']) {
        const box = page.getByLabel(label);
        await reach(box);
        await tap(box);
        await page.keyboard.type('asha@e2e.test');
      }
      await reach(button);
      await tap(button);
      await page.getByRole('alert').waitFor();
      expect(sent).toHaveLength(1);
      await reach(button);
      await tap(button);
      await expect.poll(() => sent.length).toBe(2);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await context.close();
    }
  }, 30_000);
});
