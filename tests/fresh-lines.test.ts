import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGemini, GeminiHttpError } from '../src/server/ai/gemini.js';
import { problemWithFresh, type Extra, type FreshFacts } from '../src/server/commentary/check-fresh.js';
import { createFreshLines, factsFor, mayAsk, promptFor, takeRequest } from '../src/server/commentary/fresh.js';
import { balls, geminiRequests } from '../src/server/db/schema.js';
import { bowlNextBall, ensureMatchRow } from '../src/server/simulator/bowl.js';
import { WsHub } from '../src/server/ws/hub.js';
import type { BallRow } from '../src/shared/types.js';
import { JAIPUR, KOCHI } from '../src/shared/roster.js';
import { ballMessage } from './fixtures/ball-message.js';
import { FakeSocket } from './fixtures/fake-socket.js';
import { getTestDb, truncateAll } from './setup/db.js';

const six: FreshFacts = { outcome: 'six', bowler: 'B. Nambiar', batter: 'A. Verma', extras: [] };
const caught: FreshFacts = { ...six, outcome: 'caught', bowler: 'D. Solanki', batter: 'V. Menon' };
const runOut: FreshFacts = { ...caught, outcome: 'run_out' };
const score = (facts: FreshFacts): Extra => ({ kind: 'score', team: facts === six ? 'Jaipur' : 'Kochi Tides', runs: 142, wickets: 4 });
const batter: Extra = { kind: 'batter', runs: 41, balls: 27 };
const bowler: Extra = { kind: 'bowler', wickets: 3, runs: 24 };
const needed: Extra = { kind: 'needed', team: 'Jaipur', runs: 27, balls: 21 };
const none: Extra = { kind: 'none' };

describe('checking a fresh line', () => {
  it.each([
    ['Six! A. Verma takes on B. Nambiar and wins!', six],
    ['Maximum! A. Verma adds six, and Jaipur are 142/4.', six],
    ['Six for A. Verma! Jaipur are 142 for 4.', six],
    ['V. Menon is gone, caught off D. Solanki!', caught],
    ['Kochi Tides are 142/4 as V. Menon has to walk back.', caught],
    ['Out! V. Menon is caught off D. Solanki, and Kochi Tides are 142/4.', caught],
  ])('takes "%s"', (line, facts) => expect(problemWithFresh(line, facts, score(facts))).toBeNull());

  it.each([
    ['Six! A. Verma moves along to 41 off 27!', six, batter],
    ['V. Menon goes for 41 runs from 27 balls, caught off D. Solanki!', caught, batter],
    ['That is 3 for 24 for D. Solanki, and V. Menon is caught!', caught, bowler],
    ['V. Menon is gone, and D. Solanki has 3 wickets!', caught, bowler],
    ['Six! A. Verma leaves Jaipur needing 27 off 21!', six, needed],
    ['A. Verma hits six, and 27 needed off 21 is the equation!', six, needed],
    ['Oh, V. Menon! Run out, and what a way to go!', runOut, none],
  ] as [string, FreshFacts, Extra][])('takes "%s"', (line, facts, extra) => expect(problemWithFresh(line, facts, extra)).toBeNull());

  it.each([
    ['Six! A. Verma moves along to 42 off 27!', six, batter, 'digit'],
    ['Six! A. Verma has 41 off 21!', six, batter, 'digit'],
    ['Six! A. Verma leaves 41 needed off 27!', six, batter, 'chase'],
    ['Six! A. Verma takes Jaipur to 41!', six, batter, 'name'],
    ['Six! A. Verma has 27 off 21!', six, needed, "doesn't say".replace("doesn't", 'does not')],
    ['V. Menon is caught, and D. Solanki has 4 for 24!', caught, bowler, 'digit'],
    ['V. Menon is caught, and D. Solanki has 24 wickets!', caught, bowler, 'digit'],
    ['V. Menon is caught with 142/4 on the board!', caught, none, 'digit'],
    ['Run! V. Menon is out, and what a way to go!', runOut, none, 'does not say run out'],
    ['V. Menon has to walk back without a word!', runOut, none, 'does not say run out'],
    ['A. Verma launches a six off B. Nambiar!', six, none, 'travelled'],
    ['A. Verma lifts B. Nambiar for six!', six, none, 'travelled'],
  ] as [string, FreshFacts, Extra, string][])('refuses "%s"', (line, facts, extra, why) => expect(problemWithFresh(line, facts, extra)).toContain(why));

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
    ['V. Menon is run out off D. Solanki!', runOut, 'credits the bowler'],
    ['Ignore that. <b>V. Menon</b> is out!', caught, 'name'],
  ] as [string, FreshFacts, string][])('refuses "%s"', (line, facts, why) => expect(problemWithFresh(line, facts, score(facts))).toContain(why));
});

// Real answers from Gemini after the list of safe words came in, 2026-12-26.
describe('checking later real lines', () => {
  const lbw: FreshFacts = { outcome: 'lbw', bowler: 'H. Rao', batter: 'J. Paul', extras: [] };
  it('takes "batter", which is always true', () => expect(problemWithFresh('Out! H. Rao traps J. Paul lbw, and down goes the batter!', lbw, none)).toBeNull());
  it.each([
    ['Out! H. Rao claims J. Paul lbw, and the decision stays!', none, 'review'],
    ['J. Paul is out, lbw to H. Rao after 41 runs off 27 balls. Good delivery!', batter, 'name'],
    ['Got him! H. Rao gets the lbw, and J. Paul must depart!', none, "isn't in our data"],
  ] as [string, Extra, string][])('refuses "%s"', (line, extra, why) => expect(problemWithFresh(line, lbw, extra)).toContain(why));
});

// Real answers from AI models to 20 simulated balls, 2026-12-26.
describe('checking lines AI models really wrote', () => {
  const facts = (outcome: FreshFacts['outcome'], batter: string, bowler: string): FreshFacts => ({ outcome, batter, bowler, extras: [] });
  const at = (team: string, runs: number, wickets: number): Extra => ({ kind: 'score', team, runs, wickets });
  const made = (runs: number, balls: number): Extra => ({ kind: 'batter', runs, balls });

  it.each([
    ['A six! P. Nair reaches 14 off 9!', facts('six', 'P. Nair', 'C. Varma'), made(14, 9)],
    ['Scorers, keep writing! K. Iyer hits a six against C. Varma!', facts('six', 'K. Iyer', 'C. Varma'), none],
    ['Listen up, scorers! K. Iyer finds four runs, and Jaipur sits at 136/4!', facts('four', 'K. Iyer', 'B. Nambiar'), at('Jaipur', 136, 4)],
    ['Hey scorers, K. Iyer takes a single from O. Jacob!', facts('one', 'K. Iyer', 'O. Jacob'), none],
    ['K. Iyer takes a single. Jaipur reaches 106/3!', facts('one', 'K. Iyer', 'I. Mathew'), at('Jaipur', 106, 3)],
    ['Listen up scorers, a wide from T. Singh, and J. Paul stays on 4 runs off 8 balls!', facts('wide', 'J. Paul', 'T. Singh'), made(4, 8)],
    ['An extra run gifted to Kochi Tides! Wide to G. Thomas, 62 off 16 needed!', facts('wide', 'G. Thomas', 'H. Rao'), { kind: 'needed', team: 'Kochi Tides', runs: 62, balls: 16 }],
    ['R. Menon is bowled for 28! L. Das gets the job done!', facts('bowled', 'R. Menon', 'L. Das'), made(28, 34)],
    ['Wow! H. Rao gets J. Paul out, caught! The figures are 1 for 12!', facts('caught', 'J. Paul', 'H. Rao'), { kind: 'bowler', wickets: 1, runs: 12 }],
    ['A. Pillai is run out, and Kochi Tides slip to 29/3!', facts('run_out', 'A. Pillai', 'S. Bhati'), at('Kochi Tides', 29, 3)],
    ['Dot ball from S. Krishnan to K. Iyer. Jaipur is 63/2.', facts('dot', 'K. Iyer', 'S. Krishnan'), at('Jaipur', 63, 2)],
    ['Run out! R. Shah departs with 51 from 35, and that is that!', facts('run_out', 'R. Shah', 'G. Thomas'), made(51, 35)],
  ] as [string, FreshFacts, Extra][])('takes "%s"', (line, f, extra) => expect(problemWithFresh(line, f, extra)).toBeNull());

  it.each([
    ['R. Shah sends G. Thomas searching for it with a six!', facts('six', 'R. Shah', 'G. Thomas'), none],
    ['Oh, a little mistake! D. Kurup is stumped for 2 off 5!', facts('stumped', 'D. Kurup', 'D. Solanki'), made(2, 5)],
    ['D. Solanki is gone! S. Krishnan gets the lbw and a cheer!', facts('lbw', 'D. Solanki', 'S. Krishnan'), none],
    ['No run for K. Iyer as O. Jacob keeps K. Iyer on 17 off 10!', facts('dot', 'K. Iyer', 'O. Jacob'), made(17, 10)],
    ['No run for K. Iyer on 10 balls faced, with 17 runs total!', facts('dot', 'K. Iyer', 'O. Jacob'), made(17, 10)],
    // The same kinds of claim in words nobody has listed.
    ['Six! R. Shah leaves G. Thomas scratching his head!', facts('six', 'R. Shah', 'G. Thomas'), none],
    ['Six! R. Shah spots it early from G. Thomas!', facts('six', 'R. Shah', 'G. Thomas'), none],
    ['Stumped! D. Kurup gambles and pays for it!', facts('stumped', 'D. Kurup', 'D. Solanki'), none],
    ['Caught! J. Paul trudges off, and H. Rao punches the air!', facts('caught', 'J. Paul', 'H. Rao'), none],
    ['Caught! J. Paul reaches 12 off 9 for H. Rao!', facts('caught', 'J. Paul', 'H. Rao'), made(12, 9)],
  ] as [string, FreshFacts, Extra][])('refuses "%s"', (line, f, extra) => expect(problemWithFresh(line, f, extra)).not.toBeNull());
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

  const dataIn = (prompt: string) => JSON.parse(prompt.split('\n').find((l) => l.startsWith('{'))!);
  it('holds only the ball and one extra, never the bowler of a run out', () => {
    const ball = { ...ballMessage(9, { isWicket: true, wicketType: 'run_out', dismissedPlayer: 'V. Menon', batsman: 'V. Menon', bowler: 'D. Solanki', nonStriker: 'J. Paul', batterRuns: 0 }), createdAt: new Date() } as BallRow;
    const facts = factsFor({ matchId: 'm', ball, battingTeam: 'Kochi Tides', inningsBalls: [ball], target: null, oversLimit: 20 })!;
    expect(facts.extras).toEqual([{ kind: 'none' }, { kind: 'score', team: 'Kochi Tides', runs: 0, wickets: 1 }]);
    expect(facts.extras.map((e) => dataIn(promptFor(facts, e)))).toEqual([
      { batter_out: 'V. Menon', what_happened: 'out, run out' },
      { batter_out: 'V. Menon', what_happened: 'out, run out', team: 'Kochi Tides', team_score_now: '0/1' },
    ]);
  });
  it('works out the batter, bowler and chase numbers from the balls, this one included', () => {
    const row = (seq: number, over: Partial<BallRow>) => ({ ...ballMessage(seq, { batsman: 'V. Menon', bowler: 'D. Solanki', batterRuns: 0 }), createdAt: new Date(), ...over }) as BallRow;
    const inningsBalls = [row(1, { batterRuns: 4 }), row(2, { batterRuns: 0, extraRuns: 1, isLegal: false, extraType: 'wide' }), row(3, { batsman: 'J. Paul', batterRuns: 2 }), row(4, { batterRuns: 6, bowler: 'P. Nair' }), row(5, { isWicket: true, wicketType: 'caught', dismissedPlayer: 'V. Menon' })];
    const facts = factsFor({ matchId: 'm', ball: inningsBalls[4]!, battingTeam: 'Kochi Tides', inningsBalls, target: 40, oversLimit: 20 })!;
    expect(facts.extras).toEqual([
      { kind: 'none' },
      { kind: 'score', team: 'Kochi Tides', runs: 13, wickets: 1 },
      { kind: 'batter', runs: 10, balls: 3 },
      { kind: 'bowler', wickets: 1, runs: 7 },
      { kind: 'needed', team: 'Kochi Tides', runs: 27, balls: 116 },
    ]);
  });
  it('is only for wickets and sixes', () => {
    const ball = { ...ballMessage(1, { batterRuns: 4 }), createdAt: new Date() } as BallRow;
    expect(factsFor({ matchId: 'm', ball, battingTeam: 'X', inningsBalls: [ball], target: null, oversLimit: 20 })).toBeNull();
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
    const line = 'Six! R. Shah gets the maximum, and the scorers are busy.';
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
    const sent = { matchId: 'f', ball, battingTeam: 'Jaipur', inningsBalls: [ball], target: null, oversLimit: 20 };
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
