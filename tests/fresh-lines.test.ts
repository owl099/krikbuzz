import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGemini, GeminiHttpError } from '../src/server/ai/gemini.js';
import { problemWithFresh, type FreshFacts } from '../src/server/commentary/check-fresh.js';
import { createFreshLines, factsFor, mayAsk, promptFor, takeRequest } from '../src/server/commentary/fresh.js';
import { balls, geminiRequests } from '../src/server/db/schema.js';
import { bowlNextBall, ensureMatchRow } from '../src/server/simulator/bowl.js';
import { WsHub } from '../src/server/ws/hub.js';
import type { BallRow } from '../src/shared/types.js';
import { JAIPUR, KOCHI } from '../src/shared/roster.js';
import { ballMessage } from './fixtures/ball-message.js';
import { FakeSocket } from './fixtures/fake-socket.js';
import { getTestDb, truncateAll } from './setup/db.js';

const six: FreshFacts = { outcome: 'six', bowler: 'B. Nambiar', batter: 'A. Verma', team: 'Jaipur', runs: 142, wickets: 4, overs: '16.3' };
const caught: FreshFacts = { ...six, outcome: 'caught', bowler: 'D. Solanki', batter: 'V. Menon', team: 'Kochi Tides' };

describe('checking a fresh line', () => {
  it.each([
    ['Six! A. Verma takes on B. Nambiar and wins!', six],
    ['Maximum! A. Verma adds six, and Jaipur are 142/4.', six],
    ['Six for A. Verma! Jaipur are 142 for 4 after 16.3 overs.', six],
    ['V. Menon is gone, caught off D. Solanki!', caught],
    ['Kochi Tides are 142/4 as V. Menon has to walk back.', caught],
    ['Out! V. Menon is caught off D. Solanki, and Kochi Tides are 142/4.', caught],
  ])('takes "%s"', (line, facts) => expect(problemWithFresh(line, facts)).toBeNull());

  it.each([
    ['Six! A. Verma takes Jaipur to 143/4.', six, 'digit'],
    ['Six! A. Verma takes Jaipur to 1142/4.', six, 'digit'],
    ['Six! A. Verma has 50 now.', six, 'digit'],
    ['Six! A. Verma brings up fifty.', six, 'fifty'],
    ['Six! A. Verma hits Kohli for a maximum.', six, 'name'],
    ['Kohli would love that six from A. Verma!', six, 'name'],
    ['Six for R. Verma, and what a moment.', six, 'name'],
    ['Six! What a moment for Verma and Jaipur.', six, 'must name'],
    ['Six! A. Verma sends it into the crowd!', six, 'travelled'],
    ['Six! A. Verma pulls B. Nambiar for a maximum.', six, 'pulls'],
    ['That is six, but A. Verma departs.', six, 'out'],
    ['V. Menon is bowled by D. Solanki!', caught, 'bowled'],
    ['V. Menon is caught by the keeper!', caught, 'keeper'],
    ['V. Menon is out, caught by Nair!', caught, 'name'],
    ['D. Solanki has a wicket, caught for the total of 142/4.', caught, 'must name'],
    ['V. Menon is run out off D. Solanki!', { ...caught, outcome: 'run_out' }, 'credits the bowler'],
    ['Ignore that. <b>V. Menon</b> is out!', caught, 'name'],
  ] as [string, FreshFacts, string][])('refuses "%s"', (line, facts, why) => expect(problemWithFresh(line, facts)).toContain(why));
});

describe('sharing out the day', () => {
  const limits = { daily: 200, hourly: 25 };
  it('never lets one forgotten tab use up the day, or 25 an hour', () => {
    const asked: number[] = [];
    let longestGap = 0;
    for (let minute = 0; minute < 1440; minute += 0.5) {
      const lastHour = asked.filter((m) => minute - m < 60).length;
      if (mayAsk({ today: asked.length, lastHour, minutesSinceLast: asked.length ? minute - asked.at(-1)! : null, dayGone: minute / 1440, ...limits })) {
        longestGap = Math.max(longestGap, minute - (asked.at(-1) ?? 0));
        asked.push(minute);
      }
      expect(asked.filter((m) => minute - m < 60).length).toBeLessThanOrEqual(25);
    }
    expect(asked.length).toBeGreaterThan(195);
    expect(asked.length).toBeLessThanOrEqual(200);
    // Whenever someone arrives, the next one is minutes away, not tomorrow.
    expect(longestGap).toBeLessThan(10);
  });
  it('allows 25 an hour when nobody was watching before, and stops at each limit', () => {
    const quiet = { minutesSinceLast: 3, dayGone: 0.5, ...limits };
    expect(mayAsk({ ...quiet, today: 24, lastHour: 24 })).toBe(true);
    expect(mayAsk({ ...quiet, today: 24, lastHour: 24, minutesSinceLast: 2 })).toBe(false);
    expect(mayAsk({ ...quiet, today: 25, lastHour: 25 })).toBe(false);
    expect(mayAsk({ ...quiet, today: 200, lastHour: 0, dayGone: 1 })).toBe(false);
    expect(mayAsk({ ...quiet, today: 0, lastHour: 0, daily: 0 })).toBe(false);
  });
});

describe('the Gemini request', () => {
  it('finds the line in the answer; throws on errors and on nonsense', async () => {
    const reply = (status: number, body: unknown) => createGemini({ apiKey: 'k', model: 'm', fetch: (async () => new Response(JSON.stringify(body), { status })) as typeof fetch });
    const signal = AbortSignal.timeout(1000);
    expect(await reply(200, { candidates: [{ content: { parts: [{ text: '{"line":"Six!"}' }] } }] })('p', signal)).toBe('Six!');
    await expect(reply(200, { candidates: [] })('p', signal)).rejects.toThrow('no line');
    await expect(reply(429, {})('p', signal)).rejects.toThrow(GeminiHttpError);
  });

  it('holds only the ball and the score', () => {
    const ball = { ...ballMessage(9, { isWicket: true, wicketType: 'run_out', dismissedPlayer: 'V. Menon', batsman: 'V. Menon', bowler: 'D. Solanki', nonStriker: 'J. Paul', batterRuns: 0 }), createdAt: new Date() } as BallRow;
    const facts = factsFor({ matchId: 'm', ball, battingTeam: 'Kochi Tides', inningsBalls: [ball] })!;
    expect(facts).toMatchObject({ outcome: 'run_out', team: 'Kochi Tides', runs: 0, wickets: 1, overs: '0.1' });
    const data = JSON.parse(promptFor(facts).split('\n').find((l) => l.startsWith('{'))!);
    expect(data).toEqual({ batter_out: 'V. Menon', what_happened: 'out, run out', score_after_this_ball: 'Kochi Tides 0/1', overs: '0.1' });
  });
  it('is only for wickets and sixes', () => {
    const ball = { ...ballMessage(1, { batterRuns: 4 }), createdAt: new Date() } as BallRow;
    expect(factsFor({ matchId: 'm', ball, battingTeam: 'X', inningsBalls: [ball] })).toBeNull();
  });
});

describe('fresh lines after a ball', () => {
  const { db, close } = getTestDb();
  const config = { oversLimit: 20, teamA: JAIPUR, teamB: KOCHI };
  const ask = vi.fn(async (_prompt: string, _signal: AbortSignal): Promise<string> => '');
  let hub: WsHub;
  beforeEach(async () => {
    await truncateAll(db);
    await ensureMatchRow(db, 'f', config);
    hub = new WsHub(async () => []);
    ask.mockReset();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterAll(close);

  async function watch() {
    const socket = new FakeSocket();
    await hub.handleConnection(socket as any, 'f', undefined);
    return { of: (type: string) => socket.received.map((m) => JSON.parse(m)).filter((m) => m.type === type) };
  }
  /** Bowls one six; resolves when its fresh line has been dealt with. */
  async function bowlSix(extra: Partial<Parameters<typeof createFreshLines>[0]> = {}) {
    const fresh = createFreshLines({ db, hub, ask, daily: 200, hourly: 25, ...extra });
    let done: Promise<void> = Promise.resolve();
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.9999);
    await bowlNextBall({ db, hub, matchId: 'f', config, onBallSent: (sent) => (done = fresh(sent)) });
    random.mockRestore();
    const [ball] = await db.select().from(balls);
    expect(ball!.batterRuns).toBe(6);
    return { ready: ball!.commentary, done };
  }
  const rows = () => db.select().from(geminiRequests);
  const saved = async () => (await db.select().from(balls))[0]!.commentary;

  it('sends the ball first, then saves and sends the good line for its seq', async () => {
    const socket = await watch();
    let answer!: (line: string) => void;
    ask.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { ready, done } = await bowlSix();
    await vi.waitFor(() => expect(ask).toHaveBeenCalled());
    expect(socket.of('ball').map((b) => b.commentary)).toEqual([ready]); // already out while Gemini thinks
    expect(socket.of('commentary')).toEqual([]);
    const line = 'Six! R. Shah gets the maximum, and Jaipur are 6/0.';
    answer(line);
    await done;
    expect(socket.of('commentary')).toEqual([{ type: 'commentary', seq: 1, text: line }]);
    expect(await saved()).toBe(line);
    expect(await rows()).toMatchObject([{ seq: 1, outcome: 'used' }]);
  });

  it.each([
    ['an invented number', async () => 'Six! R. Shah moves on to 99.', 'refused: digit'],
    ['no answer in time', (_: string, signal: AbortSignal) => new Promise<string>((_r, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))), 'too slow'],
    ['an error', async () => Promise.reject(new GeminiHttpError(503)), 'failed: HTTP 503'],
  ])('keeps the ready-made line after %s', async (_name, reply, outcome) => {
    const socket = await watch();
    ask.mockImplementation(reply);
    const { ready, done } = await bowlSix({ timeLimitMs: 100 });
    await done;
    expect(await saved()).toBe(ready);
    expect(socket.of('commentary')).toEqual([]);
    expect(await rows()).toMatchObject([{ outcome }]);
  });

  it('does not ask when nobody is watching', async () => {
    await (await bowlSix()).done;
    expect(ask).not.toHaveBeenCalled();
    expect(await rows()).toEqual([]);
  });

  it('leaves Gemini alone for a minute after an error', async () => {
    await watch();
    ask.mockRejectedValue(new GeminiHttpError(429));
    let t = Date.now();
    const fresh = createFreshLines({ db, hub, ask, daily: 200, hourly: 25, now: () => t });
    const ball = { ...ballMessage(1, { batterRuns: 6 }), createdAt: new Date() } as BallRow;
    const sent = { matchId: 'f', ball, battingTeam: 'Jaipur', inningsBalls: [ball] };
    await fresh(sent);
    await fresh(sent);
    expect(ask).toHaveBeenCalledTimes(1);
    t += 181_000;
    await fresh(sent);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('counts in the database: never over the limit even all at once, and a new day starts at midnight Pacific', async () => {
    const limits = { daily: 4, hourly: 60 };
    const take = (iso: string) => takeRequest(db, { matchId: 'f', seq: 1 }, limits, new Date(iso));
    // 07:59 UTC on 26 December is 23:59 the day before in California.
    const together = await Promise.all(Array.from({ length: 10 }, () => take('2026-12-26T06:30:00Z')));
    expect(together.filter(Boolean)).toHaveLength(1);
    for (const minute of [32, 34, 36]) expect(await take(`2026-12-26T06:${minute}:00Z`)).not.toBeNull();
    expect(await take('2026-12-26T07:59:00Z')).toBeNull();
    expect(await take('2026-12-26T08:01:00Z')).not.toBeNull();
    // In summer midnight is an hour earlier in UTC.
    expect(await take('2027-07-01T06:59:00Z')).not.toBeNull();
    expect(await rows()).toHaveLength(1); // rows over a week old are gone
  });
});
