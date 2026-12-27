import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { createServer as createViteServer, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';
import { chromium, type Browser, type Page } from 'playwright';
import { buildApp } from '../src/server/app.js';
import type { Picked } from '../src/server/ask/ai.js';
import { balls } from '../src/server/db/schema.js';
import { toBallMessage, type BallRow } from '../src/shared/types.js';
import { bowlNextBall, ensureMatchRow } from '../src/server/simulator/bowl.js';
import { WsHub } from '../src/server/ws/hub.js';
import { JAIPUR, KOCHI } from '../src/shared/roster.js';
import { getTestDb, truncateAll } from './setup/db.js';
import { fakeSafariKeyboard, keyboardLeaves, PHONE_HEIGHT } from './setup/keyboard.js';

const MATCH = 'demo';
const config = { oversLimit: 20, teamA: JAIPUR, teamB: KOCHI };

/** Stands in for the browser's speech recognition; the test decides what it hears through `window.mic`. */
function fakeSpeech() {
  const w = window as any;
  w.mic = null;
  w.starts = 0;
  delete w.SpeechRecognition;
  w.webkitSpeechRecognition = class {
    lang = '';
    stopped = false;
    aborted = false;
    onstart: any; onresult: any; onerror: any; onend: any;
    start() {
      w.mic = this;
      w.starts++;
    }
    stop() {
      this.stopped = true;
    }
    abort() {
      this.aborted = true;
    }
    hear(...words: string[]) {
      this.onresult?.({ results: words.map((transcript) => [{ transcript }]) });
    }
  };
}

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
  async function open(path: string, opts: { speech?: boolean; width?: number; height?: number; safari?: boolean } = {}) {
    const page = await (await browser.newContext({ viewport: { width: opts.width ?? 390, height: opts.height ?? 844 } })).newPage();
    page.setDefaultTimeout(8_000);
    if (opts.safari) await page.addInitScript(fakeSafariKeyboard);
    if (opts.speech) await page.addInitScript(fakeSpeech);
    else
      await page.addInitScript(() => {
        delete (window as any).SpeechRecognition;
        delete (window as any).webkitSpeechRecognition;
      });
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
    // No microphone, or language choice, where the browser has no speech recognition.
    expect(await page.getByRole('button', { name: /mic|voice|speak/i }).count()).toBe(0);
    expect(await page.getByRole('combobox').count()).toBe(0);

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

  const mic = (page: Page) => page.getByRole('button', { name: 'Speak your question' });
  const stopMic = (page: Page) => page.getByRole('button', { name: 'Stop listening' });
  const question = (page: Page) => page.getByPlaceholder('Ask about this match');
  /** Runs code against the fake recognition, as the browser would. */
  const browserSays = (page: Page, what: (mic: any) => void) => page.evaluate(`(${what.toString()})(window.mic)`);
  /** Writes down each question sent, and answers it here: the first test used up this minute's questions. */
  async function catchAsks(page: Page) {
    const sent: string[] = [];
    await page.route('**/api/matches/*/ask', (r) => {
      sent.push(r.request().postDataJSON().question);
      return r.fulfill({ json: { answer: 'An answer.', source: 'From the test', figure: null, usedAi: false } });
    });
    return sent;
  }
  const inBox = (page: Page, text: string) => expect.poll(() => question(page).inputValue()).toBe(text);

  it('spoken words land in the box to be corrected, and are only sent by pressing Ask', async () => {
    await bowlSix();
    const { page, errors } = await open('/ask', { speech: true });
    const asks = await catchAsks(page);
    await mic(page).click();
    await page.getByText('Starting the microphone…').waitFor();
    expect(await page.getByText('Listening…').count()).toBe(0); // not until it really is
    await browserSays(page, (m) => m.onstart());
    await page.getByText('Listening… Tap the mic to stop.').waitFor();
    expect(await page.evaluate(() => (window as any).mic.lang)).toBe('en-IN');
    await browserSays(page, (m) => m.hear('how many'));
    await browserSays(page, (m) => m.hear('how many', 'whites'));
    await inBox(page, 'how many whites');
    await browserSays(page, (m) => m.onend());
    await mic(page).waitFor();
    await page.waitForTimeout(300);
    expect(asks).toEqual([]);
    await question(page).fill('how many wides');
    await page.getByRole('button', { name: 'Ask', exact: true }).click();
    await page.getByText('An answer.').waitFor();
    expect(asks).toEqual(['how many wides']);
    await inBox(page, '');
    expect(errors).toEqual([]);
    await page.context().close();
  }, 30_000);

  it('a second tap stops it, keeping the last words; typing or asking ends it at once', async () => {
    const { page, errors } = await open('/ask', { speech: true });
    const asks = await catchAsks(page);
    await question(page).fill('who is');
    await mic(page).click();
    await browserSays(page, (m) => m.onstart());
    await browserSays(page, (m) => m.hear('bat'));
    await stopMic(page).click();
    await mic(page).waitFor();
    expect(await page.evaluate(() => (window as any).mic.stopped)).toBe(true);
    await browserSays(page, (m) => (m.hear('batting'), m.onend()));
    await inBox(page, 'who is batting'); // after what was typed
    expect(await page.getByText('Nothing was heard').count()).toBe(0);

    // Typing: late words don't undo it.
    await mic(page).click();
    await browserSays(page, (m) => (m.onstart(), m.hear('now')));
    await question(page).fill('score');
    await mic(page).waitFor();
    expect(await page.evaluate(() => (window as any).mic.aborted)).toBe(true);
    await browserSays(page, (m) => m.hear('now please'));
    await page.waitForTimeout(200);
    await inBox(page, 'score');

    // Asking while it listens.
    await mic(page).click();
    await browserSays(page, (m) => (m.onstart(), m.hear('now')));
    await page.getByRole('button', { name: 'Ask', exact: true }).click();
    await browserSays(page, (m) => m.hear('now again'));
    await vi.waitFor(() => expect(asks).toEqual(['score now']));
    await inBox(page, '');
    await vi.waitFor(async () => expect(await mic(page).isEnabled()).toBe(true));

    // Changing your mind while it asks for permission, and leaving the page.
    await mic(page).click();
    await stopMic(page).click();
    await mic(page).waitFor();
    expect(await page.evaluate(() => (window as any).mic.aborted)).toBe(true);
    await mic(page).click();
    await browserSays(page, (m) => (m.onstart(), m.hear('word '.repeat(80))));
    await expect.poll(async () => (await question(page).inputValue()).length).toBe(200);
    await page.getByRole('link', { name: 'Card' }).click();
    await vi.waitFor(async () => expect(await page.evaluate(() => (window as any).mic.aborted)).toBe(true));
    expect(errors).toEqual([]);
    await page.context().close();
  }, 30_000);

  it.each([['Android', 390], ['Android', 320], ['iPhone', 390], ['iPhone', 320]] as const)('%s keyboard at %i px: the box and the newest answer both show, and the mic still works', async (phone, width) => {
    await bowlSix();
    const { page, errors } = await open('/ask', { speech: true, width, height: PHONE_HEIGHT, safari: phone === 'iPhone' });
    await catchAsks(page);
    const list = page.getByRole('log');
    const tabs = page.getByRole('navigation');
    const suggestion = page.getByRole('button', { name: 'How many wides?' });
    await question(page).click();
    await suggestion.waitFor();
    const top = await keyboardLeaves(page, phone, 400);
    await tabs.waitFor({ state: 'detached' });
    expect(await suggestion.isVisible()).toBe(false);
    for (const text of ['first question', 'second question', 'third question']) {
      await question(page).fill(text);
      await page.getByRole('button', { name: 'Ask', exact: true }).click();
      await expect.poll(() => list.getByText('An answer.').count()).toBe(['first question', 'second question', 'third question'].indexOf(text) + 1);
      await expect.poll(() => list.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThan(2);
      expect(await question(page).evaluate((el) => el === document.activeElement)).toBe(true);
    }
    const [asked, answer, box, header] = [await list.getByText('third question').boundingBox(), await list.getByText('From the test').last().boundingBox(), await question(page).boundingBox(), await page.locator('header').boundingBox()];
    expect(header!.y).toBeCloseTo(top, 0);
    expect(asked!.y).toBeGreaterThanOrEqual(header!.y + header!.height);
    expect(answer!.y + answer!.height).toBeLessThanOrEqual(box!.y);
    expect(box!.y + box!.height).toBeLessThanOrEqual(top + 400);
    expect(box!.y + box!.height).toBeGreaterThan(top + 380);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await mic(page).click(); // the keyboard goes, as it does on a phone
    await keyboardLeaves(page, phone, null);
    await browserSays(page, (m) => (m.onstart(), m.hear('spoken')));
    await inBox(page, 'spoken');
    await stopMic(page).waitFor();
    await tabs.waitFor();
    await suggestion.waitFor();
    expect(errors).toEqual([]);
    await page.context().close();
  }, 30_000);

  it('listens in the chosen language, and remembers it', async () => {
    const { page } = await open('/ask', { speech: true });
    const language = page.getByLabel('Speak in');
    await language.waitFor();
    expect(await language.locator('option').allInnerTexts()).toEqual(['English (India)', 'Hindi']);
    await language.selectOption('Hindi');
    await page.reload();
    await language.waitFor();
    expect(await language.inputValue()).toBe('hi-IN');
    await mic(page).click();
    await browserSays(page, (m) => (m.onstart(), m.hear('स्कोर क्या है'), m.onend()));
    expect(await page.evaluate(() => (window as any).mic.lang)).toBe('hi-IN');
    await inBox(page, 'स्कोर क्या है');
    await page.evaluate(() => localStorage.setItem('krikbuzz:speech-language', 'xx'));
    await page.reload();
    await language.waitFor();
    expect(await language.inputValue()).toBe('en-IN');
    await page.context().close();
  }, 30_000);

  it('says what went wrong, and works again on the next try', async () => {
    const { page, errors } = await open('/ask', { speech: true });
    await question(page).fill('kept');
    for (const [error, message] of [
      ['not-allowed', 'The microphone is blocked'],
      ['service-not-allowed', 'Speech isn’t allowed here'],
      ['audio-capture', 'No microphone was found'],
      ['no-speech', 'Nothing was heard'],
      ['network', 'Couldn’t reach the speech service'],
      ['language-not-supported', 'can’t listen in that language'],
      ['something-new', 'The mic stopped working'],
    ] as const) {
      await mic(page).click();
      expect(await page.locator('p[aria-live="polite"]').innerText()).toBe(''); // the last message goes
      await page.evaluate((e) => (window as any).mic.onerror({ error: e }), error);
      await page.getByText(message).waitFor();
      await mic(page).waitFor();
      await inBox(page, 'kept');
    }
    await mic(page).click();
    await browserSays(page, (m) => (m.onstart(), m.onend())); // ended without an error or a word
    await page.getByText('Nothing was heard').waitFor();

    await page.clock.install();
    await mic(page).click();
    await browserSays(page, (m) => m.onstart());
    await page.clock.runFor(16_000); // a browser that never answers
    await page.getByText('Nothing was heard').waitFor();
    await mic(page).waitFor();
    expect(errors).toEqual([]);
    await page.context().close();
  }, 30_000);

  it.each([[320, 568], [390, 844], [1366, 768]])('fits at %i x %i, listening or not', async (width, height) => {
    const { page } = await open('/ask', { speech: true, width, height });
    async function check(button: ReturnType<typeof mic>) {
      const boxes = [];
      for (const part of [question(page), button, page.getByRole('button', { name: 'Ask', exact: true })]) boxes.push((await part.boundingBox())!);
      for (const [i, box] of boxes.entries()) {
        expect(box.x).toBeGreaterThanOrEqual(i === 0 ? 0 : boxes[i - 1]!.x + boxes[i - 1]!.width);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
        expect(box.y).toBe(boxes[0]!.y);
        expect(box.height).toBeGreaterThanOrEqual(44);
      }
      expect(boxes[0]!.width).toBeGreaterThan(150);
      const nav = (await page.getByRole('navigation').boundingBox())!;
      // Tabs at the bottom of a phone, at the top of a laptop.
      if (width < 1024) expect(nav.y).toBeGreaterThanOrEqual(boxes[0]!.y + boxes[0]!.height);
      else expect(nav.y + nav.height).toBeLessThanOrEqual(boxes[0]!.y);
      expect(nav.y + nav.height).toBeLessThanOrEqual(height);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      return boxes[0]!.y;
    }
    const still = await check(mic(page));
    await mic(page).click();
    await browserSays(page, (m) => m.onstart());
    await page.getByText('Listening…').waitFor();
    expect(await check(stopMic(page))).toBe(still); // nothing jumps under the finger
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
