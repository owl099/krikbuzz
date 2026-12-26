import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/server/app.js';
import { createGeminiLines } from '../src/server/ai/gemini.js';
import { takeRequest } from '../src/server/commentary/fresh.js';
import { balls, geminiRequests, inningsSummaries, matches } from '../src/server/db/schema.js';
import { bowlNextBall, ensureMatchRow, type OnBallSent } from '../src/server/simulator/bowl.js';
import { createSummaries } from '../src/server/summary/summary.js';
import { WsHub } from '../src/server/ws/hub.js';
import type { InningsSummary } from '../src/shared/summary.js';
import type { BallRow } from '../src/shared/types.js';
import type { MatchConfig } from '../src/shared/reducer.js';
import { JAIPUR, KOCHI } from '../src/shared/roster.js';
import { expectNumbersToMatch } from './fixtures/check-summary-numbers.js';
import { FakeSocket } from './fixtures/fake-socket.js';
import { getTestDb, truncateAll } from './setup/db.js';

// What decideOutcome makes of a constant random().
const FOUR = 0.94;
const ONE = 0.5;
const DOT = 0.3;
const WICKET = 0.1;
const ID = 's';

describe('innings summaries', () => {
  const { db, close } = getTestDb();
  const short: MatchConfig = { oversLimit: 1, teamA: JAIPUR, teamB: KOCHI };
  const ask = vi.fn(async (_prompt: string, _signal: AbortSignal): Promise<string[]> => []);
  let hub: WsHub;
  let app: FastifyInstance;
  let config: MatchConfig;
  let onBallSent: OnBallSent;
  let working: Promise<void>[];

  const start = (extra: Partial<Parameters<typeof createSummaries>[0]> = {}) => {
    const summarise = createSummaries({ db, hub, ask, daily: 150, ...extra });
    onBallSent = (sent) => {
      const done = summarise(sent);
      working.push(done);
      return done;
    };
  };
  beforeAll(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  beforeEach(async () => {
    await truncateAll(db);
    config = short;
    await ensureMatchRow(db, ID, config);
    await app?.close();
    hub = new WsHub(async () => []);
    app = await buildApp({ db, hub, jwtSecret: 'test-secret' });
    ask.mockReset().mockImplementation(good);
    working = [];
    start();
  });
  afterAll(async () => {
    await app.close();
    await close();
  });

  /** Three sentences that pass, from the names in the prompt. */
  const good = async (prompt: string) => {
    const parts = prompt.split('\n').filter((l) => /^\d\. \{/.test(l)).map((l) => [JSON.parse(l.slice(3).replace(/\} \(.*\)$/, '}')), /shared/.test(l)] as const);
    return parts.map(([p, shared]) => {
      if (p.what.startsWith('top')) return `${p.player} ${shared ? 'shared the highest score' : 'led the way'}, off ${p.balls_faced} ball${p.balls_faced === 1 ? '' : 's'}.`;
      if (/bowling|fewest/.test(p.what)) return `${p.player} ${shared ? 'shared' : 'had'} ${/fewest/.test(p.what) ? 'the fewest runs an over' : 'the best return'}.`;
      if (p.players) return `The best partnership was ${p.players[0]} and ${p.players[1]}.`;
      if (p.over) return `Over ${p.over} was worth the most${shared ? ', a joint best' : ''}.`;
      if (p.lost_by) return `${p.lost_by} lost these wickets in ${p.in}.`;
      return 'The last three overs were worth this many.';
    });
  };
  async function bowl(...randoms: number[]) {
    for (const value of randoms) {
      const random = vi.spyOn(Math, 'random').mockReturnValue(value);
      await bowlNextBall({ db, hub, matchId: ID, config, onBallSent });
      random.mockRestore();
    }
  }
  const settle = () => Promise.all(working);
  async function watch() {
    const socket = new FakeSocket();
    await hub.handleConnection(socket as any, ID, undefined);
    return { of: (type: string) => socket.received.map((m) => JSON.parse(m)).filter((m) => m.type === type) };
  }
  const get = async (): Promise<InningsSummary | null> => (await app.inject(`/api/matches/${ID}/summary`)).json().summary;
  const rows = () => db.select().from(inningsSummaries).orderBy(asc(inningsSummaries.seq));
  const requests = () => db.select().from(geminiRequests);
  const times = (n: number, value: number) => Array<number>(n).fill(value);

  it('is saved once, sent to everyone, and there for whoever comes later', async () => {
    const socket = await watch();
    expect(await get()).toBeNull();
    await bowl(...times(6, ONE));
    await settle();
    const summary = await get();
    expect(summary).toMatchObject({ innings: 1, seq: 6, team: 'Jaipur', runs: 6, wickets: 0, heading: 'Jaipur finish on' });
    expect(summary!.highlights.map((h) => h.ai)).toEqual([true, true, true]);
    expect(socket.of('innings_summary')).toEqual([summary]);
    expect(await rows()).toHaveLength(1);
    expect(await requests()).toMatchObject([{ purpose: 'summary', seq: 6, outcome: 'used' }]);
    expect((await app.inject('/api/matches/nope/summary')).statusCode).toBe(404);
  });

  it('a stuck AI delays no ball, and after the time limit the summary is ready-made', async () => {
    const socket = await watch();
    ask.mockImplementation((_p, signal) => new Promise((_r, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))));
    start({ timeLimitMs: 1500 });
    await bowl(...times(6, ONE));
    await vi.waitFor(() => expect(ask).toHaveBeenCalled());
    await bowl(ONE, ONE, ONE);
    expect(socket.of('ball').map((b) => b.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(socket.of('innings_summary')).toEqual([]);
    await settle();
    expect(socket.of('innings_summary')).toHaveLength(1);
    expect((await get())!.highlights.map((h) => h.ai)).toEqual([false, false, false]);
    expect(await requests()).toMatchObject([{ outcome: 'too slow' }]);
  });

  it.each([
    ['one wrong number: only that sentence is ours', async (p: string) => (await good(p)).map((l, i) => (i === 0 ? l.replace(/off \d+/, 'off 99') : l)), [false, true, true], /^refused 1 of 3: top_score/],
    ['an error', async () => Promise.reject(new Error('HTTP 503')), [false, false, false], /^failed: HTTP 503/],
  ])('after %s', async (_name, reply, ai, outcome) => {
    await watch();
    ask.mockImplementation(reply);
    await bowl(...times(6, ONE));
    await settle();
    expect((await get())!.highlights.map((h) => h.ai)).toEqual(ai);
    expect((await requests())[0]!.outcome).toMatch(outcome);
  });

  it('asks the AI only while someone watches, but someone without WebSockets counts', async () => {
    await bowl(...times(6, ONE));
    await settle();
    expect(ask).not.toHaveBeenCalled();
    expect((await get())!.highlights.some((h) => h.ai)).toBe(false);
    await app.inject(`/api/matches/${ID}/balls?since=6`);
    await bowl(...times(6, ONE));
    await settle();
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('gives every innings an AI summary, one straight after another, until the day\'s run out', async () => {
    await watch();
    start({ daily: 3 });
    for (let i = 0; i < 4; i++) {
      await bowl(...times(6, ONE));
      await settle();
    }
    expect((await rows()).map((r) => r.summary.highlights.every((h) => h.ai))).toEqual([true, true, true, false]);
  });

  it('keeps the two limits apart', async () => {
    const at = new Date();
    const take = (purpose: 'line' | 'summary', limits: { daily: number; hourly?: number }) => takeRequest(db, { matchId: ID, seq: 1, purpose }, limits, at);
    expect(await take('summary', { daily: 2 })).not.toBeNull();
    expect(await take('summary', { daily: 2 })).not.toBeNull();
    expect(await take('summary', { daily: 2 })).toBeNull();
    // Used up, yet a line still gets through, with none of the summaries counted against it.
    expect(await take('line', { daily: 1, hourly: 25 })).not.toBeNull();
    expect(await take('line', { daily: 1, hourly: 25 })).toBeNull();
    expect(await take('summary', { daily: 3 })).not.toBeNull();
  });

  it.each([
    ['a tie', times(6, ONE), 'Match tied'],
    ['a win by runs', [...times(5, ONE), DOT], 'Jaipur win by 1 run'],
    ['a bigger win by runs', times(6, DOT), 'Jaipur win by 6 runs'],
    ['a win by wickets', [WICKET, WICKET, FOUR, FOUR], 'Kochi Tides win by 8 wickets'],
  ])('heads %s', async (_name, chase, heading) => {
    await bowl(...times(6, ONE), ...chase);
    await settle();
    expect(await get()).toMatchObject({ innings: 2, heading, team: 'Kochi Tides' });
    expect((await db.query.matches.findFirst())!.round).toBe(1);
  });

  it('every number matches the scorecard for its round and innings, for whole matches with AI wording', async () => {
    config = { ...short, oversLimit: 20 };
    await db.update(matches).set({ oversLimit: 20 });
    await watch();
    while ((await db.query.matches.findFirst())!.round < 2) {
      for (let i = 0; i < 10; i++) await bowlNextBall({ db, hub, matchId: ID, config, onBallSent });
    }
    await settle();
    const all = (await db.select().from(balls).where(eq(balls.matchId, ID)).orderBy(asc(balls.seq))) as BallRow[];
    const saved = (await rows()).filter((r) => r.round < 2);
    expect(saved.map((r) => [r.round, r.innings])).toEqual([[0, 1], [0, 2], [1, 1], [1, 2]]);
    for (const { summary } of saved) {
      expect(summary.highlights.every((h) => h.ai)).toBe(true);
      expectNumbersToMatch(summary, all.filter((b) => b.round === summary.round));
    }
  }, 60_000);

  it('a server that starts after one was missed makes it, ready-made, and only once', async () => {
    onBallSent = async () => {};
    await bowl(...times(6, ONE));
    start();
    const socket = await watch();
    await bowl(ONE, ONE);
    await settle();
    expect(await rows()).toHaveLength(1);
    expect(await get()).toMatchObject({ innings: 1, team: 'Jaipur', runs: 6, seq: 6 });
    expect(socket.of('innings_summary')).toHaveLength(1);
    start(); // another restart: nothing to do
    await bowl(ONE);
    await settle();
    expect(await rows()).toHaveLength(1);
    expect(ask).not.toHaveBeenCalled();
    expect(socket.of('innings_summary')).toHaveLength(1);
  });

  it('names the right teams for a missed second innings, and leaves out one that was cut short', async () => {
    onBallSent = async () => {};
    await bowl(...times(6, ONE), ...times(6, DOT));
    start();
    await bowl(ONE);
    await settle();
    expect(await get()).toMatchObject({ round: 0, innings: 2, team: 'Kochi Tides', heading: 'Jaipur win by 6 runs' });
    await db.update(matches).set({ round: 2 }); // as after new team lists: round 1 stops after one ball
    start();
    await bowl(ONE);
    await settle();
    expect(await rows()).toHaveLength(1);
  });

  it("goes when its round's balls go to the archive", async () => {
    while ((await db.query.matches.findFirst())!.round < 6) await bowl(ONE);
    await settle();
    const kept = [...new Set((await db.select().from(balls)).map((b) => b.round))].sort();
    expect(kept).toEqual([2, 3, 4, 5]);
    expect([...new Set((await rows()).map((r) => r.round))]).toEqual(kept);
    expect(await db.select().from(inningsSummaries).where(and(eq(inningsSummaries.matchId, ID), eq(inningsSummaries.round, 5)))).toHaveLength(2);
  });

  it('reads three lines from one Gemini answer, and nothing else', async () => {
    const reply = (value: unknown) => vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(value) }] } }] })));
    const from = (value: unknown) => createGeminiLines({ apiKey: 'k', model: 'm', fetch: reply(value) as any }, 3)('p', new AbortController().signal);
    await expect(from({ lines: ['a', 'b', 'c'] })).resolves.toEqual(['a', 'b', 'c']);
    for (const bad of [{ lines: ['a', 'b'] }, { lines: ['a', 'b', 3] }, null]) await expect(from(bad)).rejects.toThrow('not 3 lines');
  });
});
